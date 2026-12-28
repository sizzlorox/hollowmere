/**
 * Save and restore of each villager's skills: the level on the Villager
 * component and the practice record (xp, last-practice tick) that raises and
 * decays it. Without them a loaded town was unskilled, so builders, farmers
 * and woodcutters worked slower than in a continuous run and the two drifted
 * apart from the first tick after a load.
 */
import type { Entity, World } from './ecs.js';
import { Villager } from './villager.js';
import { ALL_SKILLS, SkillPracticeComponent, type SkillId } from './skills-social.js';

export type SkillRecord = Record<SkillId, number>;

/** One villager's skills in a save. */
export interface SavedSkills {
  level: SkillRecord;
  /** Null before the villager first practised (no practice component yet). */
  practice: { xp: SkillRecord; practicedAt: SkillRecord } | null;
}

const copy = (r: SkillRecord): SkillRecord => ({ ...r });

/** The skills of `entity` (undefined: a record with no entity, saved unskilled). */
export function snapshotSkills(world: World, entity: Entity | undefined): SavedSkills {
  const villager = entity === undefined ? undefined : world.getComponent(entity, Villager);
  const level = villager ? copy(villager.skills as SkillRecord) : zero();
  const p = entity === undefined ? undefined : world.getComponent(entity, SkillPracticeComponent);
  return { level, practice: p ? { xp: copy(p.xp), practicedAt: copy(p.practicedAt) } : null };
}

function zero(): SkillRecord {
  return Object.fromEntries(ALL_SKILLS.map((s) => [s, 0])) as SkillRecord;
}

function fail(message: string): never {
  throw new RangeError(`settlement.setState: ${message}`);
}

function record(value: unknown, what: string, max: number): SkillRecord {
  if (typeof value !== 'object' || value === null) fail(`${what} must be an object`);
  const out = {} as SkillRecord;
  for (const s of ALL_SKILLS) {
    const v = (value as Record<string, unknown>)[s];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) {
      fail(`${what}.${s} must be a number in 0..${max}`);
    }
    out[s] = v;
  }
  return out;
}

/** Validate a saved `skills` field: undefined (older saves) or one entry per
 *  genealogy record. Throws a RangeError before any mutation. */
export function readSkillsSave(value: unknown, villagers: number): SavedSkills[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) fail('skills must be an array');
  if (value.length !== villagers)
    fail(`skills has ${value.length} entries but the genealogy has ${villagers} villagers`);
  return value.map((entry: unknown, i): SavedSkills => {
    if (typeof entry !== 'object' || entry === null) fail(`invalid skills entry ${i}`);
    const e = entry as { level?: unknown; practice?: unknown };
    const level = record(e.level, `skills[${i}].level`, 1);
    if (e.practice === null) return { level, practice: null };
    if (typeof e.practice !== 'object' || e.practice === undefined)
      fail(`skills[${i}].practice must be an object or null`);
    const p = e.practice as { xp?: unknown; practicedAt?: unknown };
    return {
      level,
      practice: {
        xp: record(p.xp, `skills[${i}].practice.xp`, Number.MAX_VALUE),
        practicedAt: record(p.practicedAt, `skills[${i}].practice.practicedAt`, Number.MAX_VALUE),
      },
    };
  });
}

/** Put saved skills back on a rebuilt villager. */
export function restoreSkills(world: World, entity: Entity, saved: SavedSkills): void {
  const villager = world.getComponent(entity, Villager);
  if (villager) villager.skills = copy(saved.level);
  if (saved.practice) {
    world.addComponent(entity, SkillPracticeComponent, {
      xp: copy(saved.practice.xp),
      practicedAt: copy(saved.practice.practicedAt),
    });
  }
}
