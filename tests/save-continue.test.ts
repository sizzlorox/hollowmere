/**
 * A loaded town plays on exactly as the run it was saved from: same state,
 * same jobs, same entity ids, same chronicle, hour by hour for days.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import {
  chronicle, fastForward, getDeathsByCause, getState, init, jsonSerialize, load, save, state, townEvents,
} from '../src/worker/index.js';
import { ww } from '../src/worker/state.js';
import { Villager } from '../src/sim/villager.js';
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
    lines.push(jsonSerialize({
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
    }));
  }
  return lines;
}

/** The town now: every villager each hour, and four times a day a hash of the
 *  full state (trees and animals too, so it costs more than the hour played). */
function town(): { tick: number; villagers: string[]; hash: string | null } {
  if (state().tickCount % (6 * HOUR) >= HOUR) return { tick: state().tickCount, villagers: villagerLines(), hash: null };
  const all = jsonSerialize({
    state: getState(),
    climate: ww.climate!.getState(),
    roads: [...ww.settlement!.getRoadTiles()],
    buildings: ww.settlement!.getBuildings(),
    deaths: getDeathsByCause(),
  });
  return { tick: state().tickCount, villagers: villagerLines(), hash: createHash('sha256').update(all).digest('hex') };
}

/** The chronicle as the panel reads it: council entries, marriages, disasters. */
function events(): unknown {
  return { council: chronicle(), town: townEvents() };
}

/** Play `hours` on, noting the town at each hour. */
function playOn(hours: number): ReturnType<typeof town>[] {
  const from = state().tickCount;
  return Array.from({ length: hours }, (_, h) => {
    fastForward(from + (h + 1) * HOUR);
    return town();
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

describe('save/load: a loaded town continues the run it was saved from', () => {
  it('saved in the middle of a game hour, loaded into another world (seed 42, day 40, 11:43)', async () => {
    init(42);
    fastForward(40 * TICKS_PER_DAY + 11 * HOUR + 43);
    expect(chronicle().length).toBeGreaterThan(0); // else an empty log would pass
    await expectSameFuture(4, () => init(7));
  }, 300_000);

  it("saved just after new year's midnight, loaded over the run itself (seed 7, year 2)", async () => {
    init(7);
    fastForward(TICKS_PER_YEAR + 1);
    expect(townEvents().length).toBeGreaterThan(0);
    await expectSameFuture(4, () => {});
  }, 300_000);
});
