import { describe, it, expect } from 'vitest';
import { init } from '../../src/worker/lifecycle.js';
import { renderState, villagerPosition, hitVillager } from '../../src/worker/render-state.js';
import { villager } from '../../src/worker/handlers.js';

// The Observer UI selects villagers by genealogy id (the inspector, the entity
// picker, ?select=villager:N, the chronicle). The renderer draws, clicks and
// follows them by the render-state id. Both must name the same villager, or a
// click inspects someone else and follow/the selection marker find nobody.
describe('render-state villager ids are the genealogy ids the inspector uses', () => {
  it('every drawn villager is the genealogy record with its id', () => {
    init(42);
    const drawn = renderState().villagers;
    expect(drawn.length).toBeGreaterThan(1);
    for (const v of drawn) expect(villager(v.id)?.name).toBe(v.name);
    // Alden is genealogy record 0 in seed 42 (?select=villager:0).
    expect(drawn.find((v) => v.id === 0)?.name).toBe(villager(0)!.name);
  });

  it('villagerPosition and hitVillager speak the same id', () => {
    init(42);
    for (const v of renderState().villagers) {
      expect(villagerPosition(v.id)).toEqual({ x: v.x, y: v.y });
      const hit = hitVillager(v.x, v.y);
      expect(hit).toBeDefined();
      const there = renderState().villagers.find((u) => u.id === hit)!;
      expect({ x: there.x, y: there.y }).toEqual({ x: v.x, y: v.y });
    }
  });
});
