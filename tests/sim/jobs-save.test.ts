/**
 * Jobs are not saved: they must follow from what is, so a loaded town puts
 * everyone to the same work as the run it was saved from (jobs.ts).
 */
import { describe, it, expect } from 'vitest';
import { init, fastForward, save, load } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { Villager } from '../../src/sim/villager.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

/** `villager id -> workplace plot` for every living villager, by id. */
function workplaces(): string[] {
  const settlement = ww.settlement!;
  const view = settlement.agentView();
  const sites = new Map(settlement.getBuildingSites().map((b) => [b.entity, `${b.typeId}@${b.x},${b.y}`]));
  const out: string[] = [];
  for (const [entity, v] of view.world.query(Villager)) {
    if (v.dead) continue;
    const at = v.workplace === null ? '-' : (sites.get(v.workplace) ?? 'camp');
    out.push(`${view.genealogyOf(entity)}:${at}`);
  }
  return out.sort();
}

describe('save/load: a loaded town works the same jobs', () => {
  it('keeps every farmer on the same field (seed 42, Y2 spring)', async () => {
    // Day 366 of seed 42: three tended fields, their farmers' skills apart.
    const saved = 366 * TICKS_PER_DAY + 10 * 60 + 5;
    const later = saved + 60; // one hourly reassignment on
    init(42);
    fastForward(saved);
    const bytes = await save();
    fastForward(later);
    const continuous = workplaces();

    await load(bytes);
    fastForward(later);

    expect(workplaces()).toEqual(continuous);
  }, 300_000);
});
