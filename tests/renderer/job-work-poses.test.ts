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
 * - seeds 6 and 3 watched for one game day in Y4 (day 1500, every tick a frame,
 *   as the renderer sees it): every worker drawn at 'work at job' on its job
 *   tile is in a work pose, and its work bar (workProgress) takes many values
 *   over the day, so the pose and the bar both change between frames.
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

describe('a watched Y4 day: every worker at its site animates its work (seeds 6 and 3, day 1500)', () => {
  /** Two towns: since fields are laid on the map their farmers take workers, and
   *  no one town staffs every workplace the same day. Day 1500, not 1000: once
   *  the council builds a mine its miners come from the same pool, and at day
   *  1000 (~18 people) no town of 11 seeds staffed the tailor. Since fields
   *  follow the farming year (economy SOWING_MONTH), day 1500 (Y5 M3, sowing)
   *  finds every town at 22-27 people. A workshop with a full store posts no
   *  job that day: seed 6 staffs the tailor, smithy, woodcutter, hunter's lodge,
   *  bakery, field and mine but not the dairy, and seed 3 the dairy. (Seed 1
   *  staffed the dairy until the economy's grain harvest was capped to what the
   *  town uses; on day 1500 its cheese store is now full.) */
  const SEEDS = [6, 3];
  const START_TICK = 1500 * TICKS_PER_DAY;
  /** Per workplace type: ticks drawn working at the site, by pose, and the work-bar values seen. */
  const seen = new Map<string, { poses: Map<string, number>; bars: Set<number> }>();

  beforeAll(() => {
    for (const seed of SEEDS) watchDay(seed);
  }, 600_000);

  /** One game day of `seed` from day 1500, every tick a frame as the renderer sees it. */
  function watchDay(seed: number): void {
    init(seed);
    fastForward(START_TICK);
    const view = ww.settlement!.agentView();
    let prev = new Map<number, RenderVillager>(renderState().villagers.map((v) => [v.id, v]));
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      const rs = renderState();
      const byId = new Map<number, RenderVillager>(rs.villagers.map((v) => [v.id, v]));
      for (const e of buildEntities(rs, 'Summer')) {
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

  it('sees the Y4 towns at work: farmer, woodcutter, miner, baker, smith, weaver, herder and hunter among them', () => {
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
