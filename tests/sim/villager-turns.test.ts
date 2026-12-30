/**
 * Villagers take turns: to think, and so to go to bed, and to finish a load of
 * work. A town rebuilt from getState() keeps the turns of the run it was saved
 * from, migrants' too, whose entity ids the rebuild changes.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import simData from '../../data/tuning.js';
import { fastForward, init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { MindComponent } from '../../src/sim/mind.js';
import type { WorldState } from '../../src/sim/settlement.js';
import type { Town } from '../../src/sim/town.js';
import { Villager } from '../../src/sim/villager.js';

const SEED = 2;
/** Past midnight: asleep, with nothing to interrupt a plan. */
const SAVED_AT = 50 * TICKS_PER_DAY + 97;

const town = (): Town => ww.settlement! as unknown as Town;
const genealogyId = (entity: number): number => town().entityToGenealogy.get(entity)!;

/** Genealogy id -> the minutes of a round, `every` long, that its turns fell on. */
class Turns extends Map<number, Set<number>> {
  note(entity: number, every: number): void {
    const id = genealogyId(entity);
    this.set(id, (this.get(id) ?? new Set()).add(town().clock.ticks % every));
  }
}

/** When everyone thinks in an hour of the night, two hours on: a rebuilt town
 *  starts at the camp, and arriving home to bed makes a villager think too. */
function thinking(): Turns {
  const turns = new Turns();
  for (let i = 0; i < 120; i++) tick();
  for (let i = 0; i < 60; i++) {
    tick();
    for (const [entity, villager, mind] of town().world.query(Villager, MindComponent)) {
      if (!villager.dead && mind.lastThinkTick === town().clock.ticks) turns.note(entity, 60);
    }
  }
  return turns;
}

/** When everyone finishes the loads of the next day. */
function loading(): Turns {
  const turns = new Turns();
  const loads = vi.spyOn(town().workLoads, 'tick');
  for (let i = 0; i < TICKS_PER_DAY; i++) {
    loads.mockClear();
    tick();
    for (const { value } of loads.mock.results) {
      for (const entity of value as number[]) turns.note(entity, simData.workLoads.ticksPerLoad);
    }
  }
  return turns;
}

describe(`a town rebuilt from getState() (seed ${SEED}, day 50, with migrants)`, () => {
  let saved: WorldState;
  let entityIds: Map<number, number>;

  beforeEach(() => {
    init(SEED);
    fastForward(SAVED_AT);
    saved = structuredClone(ww.settlement!.getState());
    entityIds = new Map(town().genealogyToEntity);
  });

  it.each([
    ['thinks', thinking],
    ['finishes its loads', loading],
  ])('%s at the same minutes', (_name, watch) => {
    const turns = watch();
    init(SEED);
    ww.settlement!.setState(saved);

    const moved = [...entityIds]
      .filter(([id, entity]) => town().genealogyToEntity.get(id) !== entity)
      .map(([id]) => id);
    expect(moved.length).toBeGreaterThan(0);
    expect(moved.filter((id) => !turns.has(id))).toEqual([]);
    expect(watch()).toEqual(turns);
  });
});
