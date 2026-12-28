/** Skills, relationships, gossip and each villager's mood. Runs last, so it
 *  sees the goals chosen and the needs felt this minute. */
import { TICKS_PER_DAY } from '../config.js';
import { World, type Entity } from '../ecs.js';
import { KnowledgeComponent } from '../knowledge.js';
import { MindComponent } from '../mind.js';
import { lifeEventMood, villagerMood } from '../mood.js';
import { situationMoods } from '../mood-situation.js';
import { remember } from '../remember.js';
import { MoodComponent, SkillPracticeComponent } from '../skills-social.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { tuning, type SimContext } from '../town-types.js';
import type { Town } from '../town.js';
import { NeedsComponent, Villager } from '../villager.js';

/** Grief/joy mood offset per genealogy id (mood.ts lifeEventMood). It only
 *  changes with the day, a birth or a death, so it is recomputed when
 *  (day, record count, population) changes; a pure function of saved state,
 *  so a loaded game gets the same values. */
export function lifeEventMoodNow(town: Town, ctx: SimContext): Float64Array {
  const records = town.genealogy.getVillagers();
  // Compared field by field, not as a string: this runs every game minute.
  const key = town.lifeMoodKey;
  const day = Math.floor(ctx.clock.ticks / TICKS_PER_DAY);
  if (
    town.lifeMood === null ||
    key.day !== day ||
    key.records !== records.length ||
    key.population !== ctx.state.population
  ) {
    town.lifeMood = lifeEventMood(records, ctx.clock.ticks);
    key.day = day;
    key.records = records.length;
    key.population = ctx.state.population;
  }
  return town.lifeMood;
}

/** Situation mood offsets per villager entity (mood-situation.ts), once a
 *  game hour: homes, jobs and families change on that scale, and this runs
 *  every game minute. */
export function situationMoodNow(town: Town, tick: number): Map<Entity, number> {
  if (town.situationMood === null || tick % 60 === 0) {
    town.situationMood = situationMoods({
      world: town.world,
      tents: tuning.startingHouses,
      jobs: town.jobs,
      genealogyOf: town.entityToGenealogy,
      records: town.genealogy.getVillagers(),
      stocks: town.economy.getStocks(),
    });
  }
  return town.situationMood;
}

const townsfolk = World.standing(Villager, NeedsComponent, MindComponent, KnowledgeComponent);

/** What sets each villager's mood apart, by its place in `rows`: grief and joy,
 *  its situation and the town's mourning. Worked out again only when one of
 *  those changes (once a game hour, a birth, a death), not every minute. */
const lotMoods = remember(
  (
    rows: ReturnType<typeof townsfolk>,
    town: Town,
    lifeMood: Float64Array,
    situation: ReadonlyMap<Entity, number>,
    mourning: number,
  ): Float64Array => {
    const lots = new Float64Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      const gid = town.entityToGenealogy.get(rows[i][0]);
      lots[i] = (gid === undefined ? 0 : (lifeMood[gid] ?? 0)) + (situation.get(rows[i][0]) ?? 0) - mourning;
    }
    return lots;
  },
);

registerTownSystem({
  name: 'skills',
  order: TICK_ORDER.skills,
  create: (town) => ({
    name: 'skills',
    onTick: (ctx: SimContext): void => {
      const tick = ctx.clock.ticks;
      // Skills practiced this tick are spared; everything else decays slowly.
      town.skills.decay(town.world, tick);
      const lifeMood = lifeEventMoodNow(town, ctx);
      const situation = situationMoodNow(town, tick);
      const mourning = town.civic.burialMoodPenalty();

      const moods = town.world.column(MoodComponent);
      const practices = town.world.column(SkillPracticeComponent);
      const moodFrom = villagerMood;
      const socializers: Entity[] = [];
      // Once a game hour, villagers at work at the same workplace bond as a crew.
      const crews = tick % 60 === 0 ? new Map<Entity, Entity[]>() : null;
      const rows = townsfolk(town.world);
      const lots = lotMoods(rows, town, lifeMood, situation, mourning);
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (row[1].dead) continue;
        const entity = row[0];
        const mind = row[3];

        // A villager standing at their job practices that job's skill.
        if (town.isAtWork(entity, mind)) {
          const job = town.jobs.get(entity)!;
          town.skills.practiceMinute(town.world, practices, entity, row[1], job.skill, tick);
          if (crews !== null) {
            const crew = crews.get(job.workplace);
            if (crew) crew.push(entity);
            else crews.set(job.workplace, [entity]);
          }
        }
        // Villagers seeking company meet and exchange gossip.
        if (mind.currentGoalId === 'socialize') {
          socializers.push(entity);
        }

        // Mood: felt needs, moved by their own lot (home, family, work,
        // food), grief/joy and recorded mood events.
        const needs = row[2];
        needs.mood = moodFrom(needs, lots[i], moods[entity] && town.skills.moodScore(town.world, entity, tick));
      }

      // Pair socializers in entity-id order; each pair meets and gossips.
      for (let i = 0; i + 1 < socializers.length; i += 2) {
        const a = socializers[i];
        const b = socializers[i + 1];
        const knowA = town.world.getComponent(a, KnowledgeComponent)!;
        const knowB = town.world.getComponent(b, KnowledgeComponent)!;
        town.skills.meet(town.world, a, b, tick, town.civic.atGatheringPlace());
        town.skills.exchangeGossip(knowA, knowB, tick);
      }
      if (crews !== null) town.skills.workTogether(town.world, [...crews.values()], tick);
    },
  }),
});
