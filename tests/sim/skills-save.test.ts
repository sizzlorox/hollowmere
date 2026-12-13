import { describe, it, expect } from 'vitest';
import { init, tick, getState, save, load } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { readSkillsSave } from '../../src/sim/skills-save.js';

/** Each living settler's name and skill levels, from the live settlement. */
function villagers() {
  return ww.settlement!.getVillagers().map((v) => ({ name: v.name, skills: v.skills }));
}

/**
 * Skills were not in the save: a loaded town was unskilled, so its builders
 * worked slower than a continuous run's and the two diverged from the first
 * tick (tests/ui/controls.test.ts save/load hash, once the founders built at
 * the camp from day one).
 */
describe('save/load keeps every villager\'s skills', () => {
  it('skill levels after a load equal the levels at the save (seed 42, tick 600)', async () => {
    init(42);
    // 10:00 on day 0: the founders sleep until 06:00, then walk to work.
    for (let i = 0; i < 600; i++) tick();
    const before = villagers().map((v) => ({ name: v.name, skills: { ...v.skills } }));
    // The founders have practised by now: a test on all-zero skills proves nothing.
    expect(before.some((v) => Object.values(v.skills).some((l) => l > 0))).toBe(true);
    const bytes = await save();
    for (let i = 0; i < 50; i++) tick();
    await load(bytes);
    expect(villagers().map((v) => ({ name: v.name, skills: { ...v.skills } }))).toEqual(before);
  });

  it('a corrupt skills entry is rejected, and a save without skills (older saves) still loads', () => {
    init(42);
    for (let i = 0; i < 50; i++) tick();
    const state = getState() as unknown as { skills: unknown[] };
    const n = state.skills.length;
    expect(readSkillsSave(undefined, n)).toBeUndefined();
    expect(readSkillsSave(state.skills, n)).toHaveLength(n);
    expect(() => readSkillsSave(state.skills.slice(1), n)).toThrow(RangeError);
    const bad = structuredClone(state.skills) as Array<{ level: Record<string, unknown> }>;
    bad[0].level.building = Number.NaN;
    expect(() => readSkillsSave(bad, n)).toThrow(/skills\[0\]\.level\.building/);
  });
});
