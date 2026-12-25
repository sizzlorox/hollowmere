/**
 * A villager thinks, and so goes to bed, at the same minute of the hour in a
 * town rebuilt from getState() as in the run it was saved from, migrants too,
 * whose entity ids the rebuild changes.
 */
import { expect, it } from 'vitest';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { MindComponent, shouldThink } from '../../src/sim/mind.js';
import { Settlement } from '../../src/sim/settlement.js';
import type { Town } from '../../src/sim/town.js';
import { Villager } from '../../src/sim/villager.js';

/** The minutes of the next hour each living villager thinks at, by genealogy id. */
function thinkMinutes(settlement: Settlement): Map<number, number[]> {
  const town = settlement as unknown as Town;
  const minutes = new Map<number, number[]>();
  for (let i = 0; i < 60; i++) {
    settlement.tick();
    const { ticks } = town.clock;
    for (const [entity, villager, mind] of town.world.query(Villager, MindComponent)) {
      if (villager.dead || mind.lastThinkTick !== ticks) continue;
      const id = town.entityToGenealogy.get(entity)!;
      minutes.set(id, [...(minutes.get(id) ?? []), ticks % 60]);
    }
  }
  return minutes;
}

it('a rebuilt town thinks at the same minutes (seed 2, day 50, with migrants)', () => {
  const original = new Settlement(2);
  // Past midnight: asleep, with nothing to interrupt a plan.
  for (let t = 0; t < 50 * TICKS_PER_DAY + 97; t++) original.tick();
  const restored = new Settlement(2);
  restored.setState(structuredClone(original.getState()));

  const town = original as unknown as Town;
  const moved = [...town.entityToGenealogy].filter(([entity, id]) => (restored as unknown as Town).genealogyToEntity.get(id) !== entity);
  expect(moved.length).toBeGreaterThan(0);

  const minutes = thinkMinutes(original);
  expect(minutes.size).toBeGreaterThan(moved.length);
  expect(thinkMinutes(restored)).toEqual(minutes);
  // One turn each: nobody was interrupted, so these are the staggered turns.
  for (const [id, at] of minutes) {
    expect(at).toHaveLength(1);
    expect(shouldThink(at[0], id, 60)).toBe(true);
  }
});
