/**
 * A villager worn out by a night on the bucket line lies down where it stands
 * by day (systems/mind.ts goal 'rest'). It used to get nothing for it: rest
 * went on falling for sixteen hours, past critical, and health with it.
 */
import { describe, expect, it } from 'vitest';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import type { Entity } from '../../src/sim/ecs.js';
import { MindComponent } from '../../src/sim/mind.js';
import { NeedsComponent, Villager } from '../../src/sim/villager.js';
import { fastForward, init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

const world = () => ww.settlement!.world;

/** Day 10 of seed 42, 08:00, with one villager at `rest`. */
function morning(rest: number): Entity {
  init(42);
  fastForward(10 * TICKS_PER_DAY + 8 * 60);
  const [entity, , needs] = world().query(Villager, NeedsComponent)[0];
  needs.rest = rest;
  world().getComponent(entity, MindComponent)!.interrupted = true;
  return entity;
}

/** The goals `entity` had over the next `minutes`. */
function goalsOver(entity: Entity, minutes: number): Set<string | null> {
  const goals = new Set<string | null>();
  for (let m = 0; m < minutes; m++) {
    tick();
    goals.add(world().getComponent(entity, MindComponent)!.currentGoalId);
  }
  return goals;
}

describe('a villager by day', () => {
  it('lies down when worn out, and is less tired for it', () => {
    const entity = morning(0.2);
    expect(goalsOver(entity, 120)).toContain('rest');
    expect(world().getComponent(entity, NeedsComponent)!.rest).toBeGreaterThan(0.25);
  });

  it('stays up when rested, and tires', () => {
    const entity = morning(0.9);
    expect(goalsOver(entity, 120)).not.toContain('rest');
    expect(world().getComponent(entity, NeedsComponent)!.rest).toBeLessThan(0.9);
  });
});
