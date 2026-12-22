/**
 * Every job is seen working at its site, not standing there.
 *
 * Seen in a watched Y3 day (docs/devlog/42-work-at-every-site.md): every
 * hunter stood all day at the hunter's lodge in the idle pose, its work bar
 * filling over a villager doing nothing. 'work at job' takes its pose from
 * the skill the job trains (game-id WORK_ANIMATION), and hunting mapped to
 * idle.
 *
 * Two checks:
 * - every building type that posts a job (jobs.ts jobSkillOf), and every
 *   unfinished site, draws its worker in a work pose;
 * - towns 2 and 4 watched for one game day each (every tick a frame, as the
 *   renderer sees it): every worker drawn at 'work at job' on its job tile is
 *   in a work pose, and its work bar (workProgress) takes many values over the
 *   day, so the pose and the bar both change between frames.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import simData from '../../data/sim.json';
import { jobSkillOf } from '../../src/sim/jobs.js';
import { Building } from '../../src/sim/building.js';
import { Villager } from '../../src/sim/villager.js';
import { actionAnimation } from '../../src/renderer/game-id.js';
import { entityAnimation } from '../../src/renderer/art.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { init, tick, fastForward } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState, type RenderVillager } from '../../src/worker/render-state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

/** The poses that show a villager doing its work (not idle, walk or carry). */
const WORK_POSES = new Set(['chop', 'build', 'farm', 'gather']);

describe('every job has a work pose', () => {
  const jobTypes = simData.buildings.map((b) => b.id).filter((id) => jobSkillOf(id, 'active') !== null);

  it('covers the brief jobs: farmer, woodcutter, miner, baker, smith, weaver, herder, hunter', () => {
    for (const id of ['field', 'woodcutter', 'quarry', 'mine', 'bakery', 'smithy', 'tailor', 'pasture', 'dairy', 'hunterLodge', 'fisherHut']) {
      expect(jobTypes).toContain(id);
    }
  });

  it.each(jobTypes)('a worker at a %s works in a work pose, not idle', (typeId) => {
    const skill = jobSkillOf(typeId, 'active')!;
    expect(WORK_POSES).toContain(actionAnimation('work at job', skill));
  });

  it('a builder on an unfinished site works in a work pose', () => {
    expect(WORK_POSES).toContain(actionAnimation('work at job', jobSkillOf('woodenHouse', 'under construction')!));
  });
});

describe('watched days: every worker at its site animates its work (seed 2 day 375, seed 4 day 495)', () => {
  /** Two towns: fields and the mine draw workers from one pool, and a workshop
   *  with a full store posts no job, so no one town staffs every workplace the
   *  same day. Seed 4 staffs the mine, the smithy and the dairy on day 495, and
   *  seed 2 the tailor on day 375. Both days are in the middle of a month that
   *  staffs them every day (seed 4 days 480-509, seed 2 days 359-389), and are
   *  among the earliest such days: the test's cost is the days simulated to get
   *  there (a town's days are one run), and it runs in test-fast, which has a
   *  600 s wall-clock cap (two towns at day 1500 took 240-380 s of it). If a
   *  sim change moves the staffing, look for other early days before going
   *  later. */
  const WATCHED = [
    { seed: 2, days: [375] },
    { seed: 4, days: [495] },
  ];
  /** Per workplace type: ticks drawn working at the site, by pose, and the work-bar values seen. */
  const seen = new Map<string, { poses: Map<string, number>; bars: Set<number> }>();

  beforeAll(() => {
    for (const { seed, days } of WATCHED) {
      init(seed);
      for (const day of days) watchDay(day);
    }
  }, 600_000);

  /** The live town's `day`, every tick a frame as the renderer sees it. */
  function watchDay(day: number): void {
    fastForward(day * TICKS_PER_DAY);
    const view = ww.settlement!.agentView();
    let prev = new Map<number, RenderVillager>(renderState().villagers.map((v) => [v.id, v]));
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      // Only villagers are read: no trees, or every frame builds thousands.
      const rs = renderState({ trees: false });
      const byId = new Map<number, RenderVillager>(rs.villagers.map((v) => [v.id, v]));
      for (const e of buildEntities(rs, 'Summer', [])) {
        if (e.kind !== 'villager') continue;
        const v = byId.get(e.id)!;
        const before = prev.get(e.id);
        // Drawn standing at work: 'work at job', on the same tile as last tick.
        if (v.action !== 'work at job' || !before || before.x !== v.x || before.y !== v.y) continue;
        const entity = view.entityOf(e.id);
        const workplace = entity == null ? null : view.world.getComponent(entity, Villager)?.workplace ?? null;
        if (workplace === null) continue;
        const typeId = view.world.getComponent(workplace, Building)?.typeId ?? 'camp';
        const s = seen.get(typeId) ?? { poses: new Map(), bars: new Set() };
        seen.set(typeId, s);
        const pose = entityAnimation({ ...e, prevTx: before.x, prevTy: before.y });
        s.poses.set(pose, (s.poses.get(pose) ?? 0) + 1);
        if (v.workProgress !== undefined) s.bars.add(Math.round(v.workProgress * 100));
      }
      prev = byId;
    }
  }

  it('sees the towns at work: farmer, woodcutter, miner, baker, smith, weaver, herder and hunter among them', () => {
    for (const id of ['field', 'woodcutter', 'mine', 'bakery', 'smithy', 'tailor', 'dairy', 'hunterLodge']) expect([...seen.keys()]).toContain(id);
  });

  it('every worker standing at its site is in a work pose, never idle', () => {
    const idle = [...seen].filter(([, s]) => [...s.poses.keys()].some((p) => !WORK_POSES.has(p)));
    expect(idle.map(([id, s]) => `${id}: ${JSON.stringify(Object.fromEntries(s.poses))}`)).toEqual([]);
  });

  it('every site shows its work bar moving: 20+ distinct fill levels over the day', () => {
    const flat = [...seen].filter(([, s]) => s.bars.size < 20);
    expect(flat.map(([id, s]) => `${id}: ${s.bars.size} levels`)).toEqual([]);
  });
});
