/**
 * The evening at home: from dusk, by the season's daylight (climate.ts
 * dayHours), until bedtime. Work stops when the light goes: villagers knock
 * off one by one, walk home and stay in, unless hunger, cold or illness press
 * or the tavern calls. In winter that is a long evening, at midsummer an hour.
 */
import { dayHours } from '../climate.js';
import type { Entity } from '../ecs.js';
import { KNOCK_OFF_SPREAD, knocksOff } from '../jobs.js';
import { flagKey, registerMindPieces } from '../mind-tables.js';
import { interrupt, MindComponent } from '../mind.js';
import { dayPart } from '../scorer.js';
import { TAVERN_GOAL } from '../tavern.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { tuning, type SimContext } from '../town-types.js';
import type { Town } from '../town.js';
import { Villager } from '../villager.js';

const EVENING_ACTION = 'spend the evening at home';
const EVENING_GOAL = 'evening';
/** Score of the evening at home: like sleep, above work without its day boost
 *  (0.4 + 0.5 diligence at most), below the tavern and any need gone low. */
const EVENING_PRIORITY = 1.0;
/** Goals that take a villager out of an evening; it may pass its own door. */
const OUT_OF_DOORS: ReadonlySet<string | null> = new Set(['work', TAVERN_GOAL]);

registerMindPieces({
  actions: [{ id: EVENING_ACTION, cost: 1, isApplicable: (s) => s.at === 'home' && !s.homely, apply: (s) => ({ ...s, homely: true }) }],
  goals: [{ id: EVENING_GOAL, facts: { homely: true }, isSatisfied: (s) => s.homely === true }],
  facts: { homely: { start: false, key: flagKey } },
});

registerTownSystem({
  name: 'evening',
  order: TICK_ORDER.mind + 10,
  create: (town) => ({
    name: 'evening',
    /** Dusk calls each villager off in its turn; waiting for its hourly think
     *  left workers out in the dark for up to an hour more. */
    rouse: ({ clock }: SimContext): void => {
      const { dayOfYear, timeOfDay } = clock;
      const { dusk } = dayHours(dayOfYear);
      if (timeOfDay < dusk || timeOfDay >= dusk + KNOCK_OFF_SPREAD) return;
      for (const [entity, villager, mind] of town.world.query(Villager, MindComponent)) {
        if (villager.dead || mind.currentGoalId === EVENING_GOAL) continue;
        if (knocksOff(dayOfYear, timeOfDay, town.entityToGenealogy.get(entity) ?? 0)) interrupt(mind);
      }
    },
    motives: ({ consider }): void => {
      if (isEvening(town)) consider(EVENING_GOAL, 'personal', undefined, EVENING_PRIORITY);
    },
  }),
});

function isEvening({ clock }: Town): boolean {
  return dayPart(clock.dayOfYear, clock.timeOfDay) === 'evening';
}

/** True while `entity` spends the evening inside its own house: it is behind
 *  the door, not standing on the tile beside it. Tent dwellers sit out by the
 *  camp fire until bedtime. */
export function indoorsForEvening(town: Town, entity: Entity, villager: Villager, goal: string | null): boolean {
  // Past bedtime it is still in, until its own think sends it to sleep.
  if (goal !== EVENING_GOAL && (OUT_OF_DOORS.has(goal) || !isEvening(town))) return false;
  const { home } = villager;
  const inHouse = home !== null && home >= tuning.startingHouses && town.households.stockOf(home) !== null;
  return inHouse && town.isAtHome(entity);
}
