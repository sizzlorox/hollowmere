/**
 * Finding d76ce2da: on seed 42, 11-14 of 15 buildings stayed 'damaged' from
 * day 405 to day 675. Seed 42 gets no damaging storm by day 675 on its own
 * any more, so this strikes the town itself: on day 405 two full-strength
 * storms hit every standing building (the same `damageBuilding` effect a
 * storm or flood applies), then the full worker sim runs on to day 675. The
 * council must order repairs and the builders must finish them, so most of the
 * town is standing in good repair again by then.
 */
import { describe, expect, it } from 'vitest';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Building } from '../../src/sim/building.js';
import type { World } from '../../src/sim/ecs.js';

const SEED = 42;
const STORM_DAY = 405;
const CHECK_DAY = 675;
/** Most buildings must be repaired: at most this share may still be damaged. */
const MAX_DAMAGED_SHARE = 0.3;

function runToDay(day: number): void {
  while (Math.floor((ww.settlement?.getTickCount() ?? 0) / TICKS_PER_DAY) < day) tick();
}

function townBuildings(): Building[] {
  // The settlement keeps its ECS world private; the test reads it directly.
  const world = (ww.settlement as unknown as { world: World }).world;
  return [...world.query(Building)].map(([, b]) => b);
}

/** Buildings that are finished and standing (active or damaged). */
function standing(): Building[] {
  return townBuildings().filter((b) => b.state === 'active' || b.state === 'damaged');
}

describe('storm repair (seed 42)', () => {
  it('repairs a storm-struck town: at most 30% still damaged 270 days later', () => {
    init(SEED);
    runToDay(STORM_DAY);

    for (const b of townBuildings()) {
      b.applyDisasterEffect('damageBuilding', 1);
      b.applyDisasterEffect('damageBuilding', 1);
    }
    const struck = standing();
    const damagedAfterStorm = struck.filter((b) => b.state === 'damaged').length;
    // The storm must really have damaged most of the town, or the check below
    // proves nothing.
    expect(struck.length).toBeGreaterThanOrEqual(10);
    expect(damagedAfterStorm / struck.length).toBeGreaterThan(0.8);

    runToDay(CHECK_DAY);

    const town = standing();
    const damaged = town.filter((b) => b.state === 'damaged');
    const summary = damaged.map(
      (b) => `${b.typeId} ${Math.round(b.condition * 100)}% ${b.repair ? 'ordered' : 'no order'}`,
    );
    expect(
      damaged.length / town.length,
      `still damaged on day ${CHECK_DAY}: ${summary.join('; ')}`,
    ).toBeLessThanOrEqual(MAX_DAMAGED_SHARE);
  }, 300_000);
});
