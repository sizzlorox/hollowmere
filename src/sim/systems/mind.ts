/** The villagers' minds: what each wants now, and the plan that gets it there. */
import { dayHours } from '../climate.js';
import { breaksMayTurn, breakTurns, onWorkBreak } from '../jobs.js';
import { KnowledgeComponent } from '../knowledge.js';
import { interrupt, MindComponent, shouldThink, think, type MindContextBuilder } from '../mind.js';
import { MIND_ACTIONS, MIND_GOALS, NEED_SATISFIED, WARMED_THROUGH, planMind, startFacts } from '../mind-tables.js';
import type { Action, Goal, WorldState as PlanWorldState } from '../planner.js';
import { dayPart, SLEEP_PRIORITY, type Motive, type MotiveType, type ScoreContext } from '../scorer.js';
import { World } from '../ecs.js';
import { remember } from '../remember.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext } from '../town-types.js';
import type { Town } from '../town.js';
import { NeedsComponent, Villager } from '../villager.js';

const thinkers = World.standing(Villager, NeedsComponent, MindComponent);
type Thinker = ReturnType<typeof thinkers>[number];
const minds = World.standing(Villager, MindComponent);

/** Each thinker's turn (Town.turnOf), by its place in `rows`. */
const turnsOf = remember((rows: ReturnType<typeof thinkers>, town: Town): readonly number[] =>
  rows.map(([entity]) => town.turnOf(entity)),
);

/** The living villagers who think on `tick` (their staggered slot, or an
 *  interrupted plan). */
function mindsDue(town: Town, tick: number): readonly Thinker[] {
  const due = [];
  const isTurn = shouldThink;
  const rows = thinkers(town.world);
  const turns = turnsOf(rows, town);
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (row[1].dead) continue;
    const mind = row[3];
    if (mind.interrupted || isTurn(tick, turns[i], mind.thinkInterval)) due.push(row);
  }
  return due;
}

/** Send out the calls due this minute (SimSystem.wakeCalls): whom one reaches
 *  thinks again now. */
function sendWakeCalls({ clock, systems, world }: Town): void {
  for (const { wakeCalls } of systems.with('wakeCalls')) {
    for (const call of wakeCalls) {
      if (!call.isDue(clock)) continue;
      const rows = minds(world);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row[1].dead && call.reaches(row[0], row[2], clock)) interrupt(row[2]);
      }
    }
  }
}

/** What one villager weighs its motives by. A class, not a literal with a
 *  getter: making one of those is slow, and villagers think all day long. */
class Thought implements ScoreContext {
  readonly needs: ScoreContext['needs'];
  readonly traits: ScoreContext['traits'];
  readonly timeOfDay: number;
  readonly dayOfYear: number;
  readonly season: number;
  readonly temperature: number;
  readonly weather: string;
  readonly jobDuty: string | null;
  readonly familyObligations: readonly string[];

  constructor(
    private readonly knowledge: KnowledgeComponent,
    seen: Omit<ScoreContext, 'knownFacts'>,
  ) {
    this.needs = seen.needs;
    this.traits = seen.traits;
    this.timeOfDay = seen.timeOfDay;
    this.dayOfYear = seen.dayOfYear;
    this.season = seen.season;
    this.temperature = seen.temperature;
    this.weather = seen.weather;
    this.jobDuty = seen.jobDuty;
    this.familyObligations = seen.familyObligations;
  }

  /** Copied only when read: a villager knows ever more facts as gossip
   *  spreads, and the scorer does not read them. */
  get knownFacts(): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.knowledge.knownFacts).map(([key, entry]) => [key, entry.value]));
  }
}

registerTownSystem({
  name: 'mind',
  order: TICK_ORDER.mind,
  create: (town) => ({
    name: 'mind',
    wakeCalls: [
      // Dawn wakes the sleepers.
      {
        isDue: ({ dayOfYear, timeOfDay }) => timeOfDay === dayHours(dayOfYear).dawn,
        reaches: (_entity, mind) => town.hasTurnedIn(mind),
      },
      // A worker's break starts and ends (jobs.ts onWorkBreak).
      {
        isDue: ({ timeOfDay }) => breaksMayTurn(timeOfDay),
        reaches: (entity, _mind, { timeOfDay }) =>
          town.jobs.has(entity) && breakTurns(timeOfDay, town.entityToGenealogy.get(entity) ?? 0),
      },
    ],
    onTick: (ctx: SimContext): void => {
      const tick = ctx.clock.ticks;
      sendWakeCalls(town);
      for (const system of town.systems.with('rouse')) system.rouse(ctx);
      // Thinking is staggered: on most ticks nobody is due, so skip building
      // the per-tick context (a stocks copy and a closure set) entirely.
      const due = mindsDue(town, tick);
      if (due.length === 0) return;
      const campFood = ctx.state.food + ctx.economy.famineFoodKg();
      const campFirewood = ctx.economy.getStock('firewood');
      const timeOfDay = ctx.clock.timeOfDay;
      const { dayOfYear } = ctx.clock;
      const part = dayPart(dayOfYear, timeOfDay);
      const night = part === 'night';
      const byDay = part === 'work';
      const season = ctx.clock.season;
      const temperature = town.outdoorTemperature();
      const weather = 'clear';
      const builder: MindContextBuilder = {
        motives: (entity: number): readonly Motive[] => {
          const needsC = town.world.getComponent(entity, NeedsComponent);
          if (!needsC) return [];
          const m: Motive[] = [];
          const consider = (
            id: string,
            type: MotiveType,
            need: string | undefined,
            basePriority: number,
            enough = NEED_SATISFIED,
          ): void => {
            if (need !== undefined) {
              const value = (needsC as unknown as Record<string, number>)[need];
              if (value !== undefined && value > enough) return;
            }
            m.push({ id, type, basePriority, need: need ?? undefined, facts: {}, isSatisfied: () => false });
          };
          consider('eat', 'survival', 'hunger', 0.5);
          consider('drink', 'survival', 'thirst', 0.5);
          // Cold sends a villager home; once by its fire it warms right
          // through before it goes out again, not back out at the first
          // degree. After dusk it stays in by that fire anyway, and at night
          // its bed is beside it: the cold sends it to sleep there.
          const tired = needsC.rest <= NEED_SATISFIED;
          const chilled = needsC.warmth <= NEED_SATISFIED;
          if (!night)
            consider(
              'warmth',
              'survival',
              'warmth',
              0.5,
              byDay && town.warmingAtHome(entity) ? WARMED_THROUGH : NEED_SATISFIED,
            );
          // At night everyone goes home to sleep; a tired villager by day
          // rests where it stands. Sleep scores a flat SLEEP_PRIORITY: above
          // work at night (base plus diligence, no day boost), level with or
          // below any need gone under the threshold, so a hungry or sick
          // villager sees to that first, until it has gone without sleep so
          // long that rest is a need of its own, which by night outweighs
          // the others, bar a fire (well.ts) and water that cannot wait. The
          // evening before it is spent at home (systems/evening.ts), where
          // there is no need to lie down.
          if (night) consider('sleep', 'personal', tired ? 'rest' : chilled ? 'warmth' : undefined, SLEEP_PRIORITY);
          else if (byDay) consider('rest', 'personal', 'rest', 0.5);
          // Company, purpose and safety wait for the morning: their urgency
          // grows past SLEEP_PRIORITY as the need falls, and a jobless
          // villager low on purpose stood 'looking for work' in the street
          // all night instead of going to bed. At home asleep it is sheltered.
          // One with a job works by day and leaves it for company or a home
          // only on its break (jobs.ts onWorkBreak); its purpose is its job.
          const employed = town.jobs.has(entity);
          const free = byDay && (!employed || onWorkBreak(timeOfDay, town.entityToGenealogy.get(entity) ?? 0));
          if (free) consider('socialize', 'social', 'social', 0.3);
          // Work is a duty only for a villager with a job: one with none
          // used to keep the 'work' goal for days with nowhere to go.
          if (employed) consider('work', 'duty', undefined, 0.4);
          if (byDay && !employed) consider('purpose', 'personal', 'purpose', 0.3);
          if (free) consider('safety', 'personal', 'safety', 0.3);
          consider('health', 'survival', 'health', 0.8);
          // What the rest of town life asks of it (an evening at the tavern).
          const pressed = m.some((motive) => motive.type === 'survival');
          for (const system of town.systems.with('motives')) system.motives({ entity, tick, night, pressed, consider });
          // Lowest of all and need-free, so it wins only when nothing else
          // is on the list: a villager with no job and no pressing need
          // takes leisure instead of thinking up no goal at all.
          consider('leisure', 'personal', undefined, 0.1);
          return m;
        },
        build: (entity: number, _tick: number, knowledge: KnowledgeComponent): ScoreContext => {
          const needsC = town.world.getComponent(entity, NeedsComponent)!;
          const villager = town.world.getComponent(entity, Villager)!;
          return new Thought(knowledge, {
            needs: {
              hunger: needsC.hunger,
              thirst: needsC.thirst,
              warmth: needsC.warmth,
              rest: needsC.rest,
              health: needsC.health,
              social: needsC.social,
              safety: needsC.safety,
              purpose: needsC.purpose,
              mood: needsC.mood,
            },
            traits: villager.traits,
            timeOfDay,
            dayOfYear,
            season,
            temperature,
            weather,
            jobDuty: null,
            familyObligations: [],
          });
        },
        worldState: (entity: number): PlanWorldState => {
          const needsC = town.world.getComponent(entity, NeedsComponent)!;
          // It eats and warms itself from its own home's stock; a camper,
          // from the store beside the camp fire.
          const home = town.households.stockOf(town.world.getComponent(entity, Villager)!.home);
          const foodStock = home ? home.foodKg : campFood;
          const firewoodStock = home ? home.firewoodKg : campFirewood;
          const facts: PlanWorldState = {
            ...startFacts(),
            // Where the villager really stands: a plan that needs home
            // (sleep, the hearth, the larder) walks there first.
            at: town.isAtHome(entity) ? 'home' : 'away',
            fed: false,
            drunk: false,
            warm: false,
            rested: false,
            worked: false,
            socialized: false,
            purposeful: false,
            safe: false,
            healthy: false,
            idled: false,
            hunger: needsC.hunger,
            thirst: needsC.thirst,
            warmth: needsC.warmth,
            rest: needsC.rest,
            // Every need a goal reads: without purpose and safety here those
            // goals read as met (?? 1) and a villager in want of them idled.
            health: needsC.health,
            social: needsC.social,
            purpose: needsC.purpose,
            safety: needsC.safety,
            foodStock,
            firewoodStock,
            timeOfDay,
            season,
            temperature,
            weather,
          };
          for (const system of town.systems.with('mindFacts')) Object.assign(facts, system.mindFacts(entity));
          return facts;
        },
        goalFor: (motiveId: string): Goal | null => MIND_GOALS[motiveId] ?? null,
        actions: (): readonly Action[] => MIND_ACTIONS,
        plan: planMind,
      };
      for (const [entity, , , mind] of due) {
        const knowledge = town.world.getComponent(entity, KnowledgeComponent);
        if (!knowledge) continue;
        think(entity, tick, mind, knowledge, builder);
      }
    },
  }),
});
