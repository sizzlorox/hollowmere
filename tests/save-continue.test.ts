/**
 * A loaded town plays on exactly as the run it was saved from: same state,
 * same jobs, same entity ids, same chronicle, hour by hour for days and day by
 * day for a month.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  chronicle,
  disasterEvents,
  fastForward,
  getDeathsByCause,
  getState,
  init,
  jsonSerialize,
  load,
  save,
  state,
  townEvents,
  triggerDisaster,
  yearlyRecords,
} from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';
import { saveSystems } from '../src/worker/lifecycle.js';
import { Movement, Villager } from '../src/sim/villager.js';
import { MindComponent } from '../src/sim/mind.js';
import { Position } from '../src/sim/position.js';
import { Hauling } from '../src/sim/haul.js';
import { RelationshipsComponent } from '../src/sim/skills-social.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../src/sim/config.js';

const HOUR = 60;

/** What every villager is and does now, one line each. */
function villagerLines(): string[] {
  const { world, genealogyOf } = ww.settlement!.agentView();
  const lines: string[] = [];
  for (const [entity, v] of world.query(Villager)) {
    const mind = world.getComponent(entity, MindComponent);
    const at = world.getComponent(entity, Position);
    lines.push(
      jsonSerialize({
        entity,
        id: genealogyOf(entity),
        name: v.name,
        at: at && [at.x, at.y],
        workplace: v.workplace,
        haul: world.getComponent(entity, Hauling)?.jobEntity,
        goal: mind?.currentGoalId,
        step: mind?.currentPlan[mind.planStepIndex]?.actionId,
        skills: v.skills,
        knows: world.getComponent(entity, RelationshipsComponent)?.affinity,
      }),
    );
  }
  return lines;
}

/** A hash of each part of everything a save holds, by name, so that a drift
 *  says where it is: the town and its ECS world, land, council and logs. */
function stateHashes(): Record<string, string> {
  const { live, ...summary } = ww.settlement!.saveState();
  const { components, ...entities } = live.world;
  const parts = {
    ...summary,
    ...live,
    ...components,
    world: entities,
    climate: ww.climate!.getState(),
    ecology: ww.ecology!.getState(),
    council: ww.council!.getState(),
    logs: saveSystems(),
  };
  return Object.fromEntries(
    Object.entries(parts).map(([name, part]) => [
      name,
      createHash('sha256')
        .update(jsonSerialize(part) ?? '')
        .digest('hex'),
    ]),
  );
}

interface Seen {
  tick: number;
  villagers: string[];
  /** Null where it was not asked for: it costs more than the hour played. */
  hashes: Record<string, string> | null;
}
const town = (withHashes = true): Seen => ({
  tick: state().tickCount,
  villagers: villagerLines(),
  hashes: withHashes ? stateHashes() : null,
});

/** The chronicle as the panel reads it: council entries, marriages, disasters. */
function events(): unknown {
  return structuredClone({ council: chronicle(), town: townEvents(), debug: disasterEvents() });
}

/** Play `hours` on, noting the town at each hour and its hashes four times a day. */
function playOn(hours: number): Seen[] {
  const from = state().tickCount;
  return Array.from({ length: hours }, (_, h) => {
    const at = from + (h + 1) * HOUR;
    fastForward(at);
    return town(at % (6 * HOUR) < HOUR);
  });
}

/** Save now, play the run on, then load the save and play that on as well. */
async function expectSameFuture(days: number, beforeLoad: () => void): Promise<void> {
  const atSave = town();
  const eventsAtSave = events();
  const bytes = await save();
  const continued = playOn(days * 24);
  const eventsAfter = events();

  beforeLoad();
  await load(bytes);
  expect(town()).toEqual(atSave);
  expect(events()).toEqual(eventsAtSave);

  const loaded = playOn(days * 24);
  for (let h = 0; h < continued.length; h++) {
    expect(loaded[h], `hour ${h + 1} after the save`).toEqual(continued[h]);
  }
  expect(events()).toEqual(eventsAfter);
}

const sum = (tally: object): number => Object.values(tally).reduce((a: number, b: number) => a + b, 0);

describe('save/load: a loaded town continues the run it was saved from', () => {
  it('saved in the middle of a game hour, loaded into another world (seed 42, day 40, 11:43)', async () => {
    init(42);
    fastForward(40 * TICKS_PER_DAY + 11 * HOUR + 43);
    expect(chronicle().length).toBeGreaterThan(0); // else an empty log would pass
    await expectSameFuture(4, () => init(7));
  }, 300_000);

  it('saved while a carrier is still on a step its load slows (seed 45, the first loads)', async () => {
    init(45);
    const onSlowStep = (): boolean =>
      ww
        .settlement!.world.query(Movement, Hauling)
        .some(([, move, hauling]) => hauling.jobEntity !== null && move.owed >= 1);
    for (let t = 1; t <= TICKS_PER_DAY && !onSlowStep(); t++) fastForward(t);
    expect(onSlowStep()).toBe(true);
    await expectSameFuture(2, () => init(7));
  }, 300_000);

  it("saved just after new year's midnight, loaded over the run itself (seed 7, year 2)", async () => {
    init(7);
    fastForward(TICKS_PER_YEAR + 1);
    expect(townEvents().length).toBeGreaterThan(0);
    await expectSameFuture(4, () => {});
  }, 300_000);

  it.each([42, 3])(
    'saved at any hour around new year, for 30 days (seed %i)',
    async (seed) => {
      init(seed);
      // One of the old year's dead and a row in the debug log, so the saves
      // below have a death by cause and that row to lose.
      fastForward(TICKS_PER_YEAR - TICKS_PER_DAY + 9 * HOUR);
      triggerDisaster('accident');
      expect(getDeathsByCause().accident).toBeGreaterThan(0);

      const minutesFromNewYear = [
        -6 * HOUR + 23, // 18:23 on the last day: the year's deaths are not on record yet
        1, // the first minute after midnight
        6 * HOUR + 47, // 06:47
        13 * HOUR, // 13:00, on the hour
        23 * HOUR + 31, // 23:31
      ];
      const saves: Array<{
        bytes: Uint8Array;
        at: Seen;
        events: unknown;
        deaths: Record<string, number>;
        name: string;
      }> = [];
      for (const minute of minutesFromNewYear) {
        fastForward(TICKS_PER_YEAR + minute);
        saves.push({
          bytes: await save(),
          at: town(),
          events: events(),
          deaths: { ...getDeathsByCause() },
          name: `saved ${minute} min from new year`,
        });
      }
      // Every 25 hours, so that each look falls at another hour of the day.
      const looks = Array.from({ length: 29 }, (_, i) => state().tickCount + (i + 1) * 25 * HOUR);
      const play = (): Seen[] => looks.map((tick) => (fastForward(tick), town()));
      const continued = play();
      const after = { events: events(), records: structuredClone(yearlyRecords()) };
      expect(getState().population).toBeGreaterThan(0);

      for (const { bytes, at, events: then, deaths, name } of saves) {
        init(7);
        await load(bytes);
        expect(town(), name).toEqual(at);
        expect(events(), name).toEqual(then);
        expect(getDeathsByCause(), name).toEqual(deaths);
        expect(sum(getDeathsByCause()), name).toBe(getState().deathsThisYear);
        play().forEach((seen, i) => expect(seen, `${name}, look ${i + 1}`).toEqual(continued[i]));
        expect({ events: events(), records: yearlyRecords() }, name).toEqual(after);
      }
      // The old year went on record with its deaths and their causes, also in
      // the run loaded from before midnight.
      const [oldYear] = after.records;
      expect(oldYear!.deathsByCause.accident).toBeGreaterThan(0);
      expect(sum(oldYear!.deathsByCause)).toBe(oldYear!.deaths);
    },
    600_000,
  );
});
