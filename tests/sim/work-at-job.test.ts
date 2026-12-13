/**
 * devlog 24 bug 2: from year 1 every villager sat at home on 'work at job'
 * with Work: none. Once the founding sites were built, 'work at job' had no
 * destination (it only led to unfinished construction sites), no villager
 * ever got a workplace, and the skill "practised" was a hash of the entity id,
 * trained while standing at home.
 *
 * Seed 42 at day 495, 10:00: villagers must be out at a workplace, drawn in a
 * work pose, practising that workplace's skill.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState, type SimRenderState } from '../../src/worker/render-state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Villager } from '../../src/sim/villager.js';
import { Building } from '../../src/sim/building.js';
import { Position } from '../../src/sim/position.js';
import { SkillPracticeComponent } from '../../src/sim/skills-social.js';
import { actionAnimation } from '../../src/renderer/game-id.js';
import { jobSkillOf } from '../../src/sim/jobs.js';

const DAY = 495;
const HOUR = 10;

/** Chebyshev distance from (x, y) to the nearest tile of a building's footprint. */
function distanceToBuilding(x: number, y: number, workplace: number): number {
  const world = ww.settlement!.agentView().world;
  const b = world.getComponent(workplace, Building)!;
  const pos = world.getComponent(workplace, Position)!;
  let best = Infinity;
  for (const f of b.footprint) {
    best = Math.min(best, Math.max(Math.abs(pos.x + f.dx - x), Math.abs(pos.y + f.dy - y)));
  }
  return best;
}

describe('villagers work at a job in year 1 (seed 42)', () => {
  let frame: SimRenderState;

  beforeAll(() => {
    init(42);
    const target = DAY * TICKS_PER_DAY + HOUR * 60;
    for (let t = 0; t < target; t++) tick();
    frame = renderState();
  }, 240_000);

  /** The ECS entity of a drawn villager (render ids are genealogy ids). */
  function entityOf(rv: { id: number }): number {
    return ww.settlement!.agentView().entityOf(rv.id)!;
  }

  /** Entities of the villagers drawn working at their own workplace right now. */
  function workingAtWorkplace(): number[] {
    const world = ww.settlement!.agentView().world;
    const out: number[] = [];
    for (const rv of frame.villagers) {
      if (rv.dead) continue;
      const v = world.getComponent(entityOf(rv), Villager)!;
      if (v.workplace === null) continue;
      if (rv.action !== 'work at job') continue;
      if (actionAnimation(rv.action, rv.work) === 'idle') continue;
      if (distanceToBuilding(rv.x, rv.y, v.workplace) > 1) continue;
      out.push(entityOf(rv));
    }
    return out;
  }

  it('at least 3 villagers stand at their workplace in a visible work pose', () => {
    expect(workingAtWorkplace().length).toBeGreaterThanOrEqual(3);
  });

  it('each worker practises the skill of its workplace, and it has risen above zero', () => {
    const world = ww.settlement!.agentView().world;
    const now = ww.settlement!.getTickCount();
    const workers = workingAtWorkplace();
    expect(workers.length).toBeGreaterThanOrEqual(3);
    for (const id of workers) {
      const v = world.getComponent(id, Villager)!;
      const b = world.getComponent(v.workplace!, Building)!;
      const skill = jobSkillOf(b.typeId, b.state);
      expect(skill).not.toBeNull();
      const rv = frame.villagers.find((r) => entityOf(r) === id)!;
      expect(rv.work).toBe(skill);
      const practice = world.getComponent(id, SkillPracticeComponent)!;
      expect(now - practice.practicedAt[skill!]).toBeLessThanOrEqual(60);
      expect(v.skills[skill!]).toBeGreaterThan(0);
    }
  });

  it('the inspector names a workplace for working villagers', () => {
    const world = ww.settlement!.agentView().world;
    const named = frame.villagers.filter((rv) => !rv.dead && world.getComponent(entityOf(rv), Villager)!.workplace !== null);
    expect(named.length).toBeGreaterThanOrEqual(3);
  });
});
