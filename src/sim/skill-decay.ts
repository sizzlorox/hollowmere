/** How unpracticed skills fade (data/tuning.ts `skills`). */
import simData from '../../data/tuning.js';
import type { Entity } from './ecs.js';
import type { SkillId } from './skills-social.js';

// Read once: this runs for every skill of every villager every game minute.
const {
  minLevel: MIN_LEVEL,
  maxLevel: MAX_LEVEL,
  decayGracePeriodTicks: GRACE_TICKS,
  decayPerTickUnpracticed: DECAY_PER_TICK,
} = simData.skills;

/** A skill's level after one tick of decay, given the tick it was last
 *  practiced: unchanged while within the grace period or already at the
 *  floor (clamping would put it straight back), else one step down. */
function decayedLevel(level: number, practicedAt: number, tick: number): number {
  if (level === MIN_LEVEL && MIN_LEVEL <= MAX_LEVEL) return level;
  if (tick - practicedAt <= GRACE_TICKS) return level;
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, level - DECAY_PER_TICK));
}

/** The skills decaySkills names one by one. Adding a SkillId without decaying
 *  it there fails to compile here. */
const DECAYED_SKILLS = {
  farming: true,
  woodcutting: true,
  building: true,
  hunting: true,
  crafting: true,
  healing: true,
  teaching: true,
} as const satisfies Record<SkillId, true>;
void DECAYED_SKILLS;

type Levels = Record<SkillId, number>;

/** One tick of decay for everyone alive: each row a villager and when it last
 *  practiced each skill. */
export function fadeSkills(
  rows: ReadonlyArray<
    readonly [Entity, { readonly dead: boolean; readonly skills: Levels }, { readonly practicedAt: Readonly<Levels> }]
  >,
  tick: number,
): void {
  for (let i = 0; i < rows.length; i++) {
    const villager = rows[i][1];
    if (!villager.dead) decaySkills(villager.skills, rows[i][2].practicedAt, tick);
  }
}

/**
 * One tick of decay on one villager's `levels`, last practiced `at`.
 *
 * Every skill by name, not `levels[skill]` over ALL_SKILLS: a property read
 * under a changing key is several times slower. DECAYED_SKILLS is checked
 * against SkillId.
 */
function decaySkills(levels: Levels, at: Readonly<Levels>, tick: number): void {
  let l: number;
  let n: number;
  l = levels.farming;
  n = decayedLevel(l, at.farming, tick);
  if (n !== l) levels.farming = n;
  l = levels.woodcutting;
  n = decayedLevel(l, at.woodcutting, tick);
  if (n !== l) levels.woodcutting = n;
  l = levels.building;
  n = decayedLevel(l, at.building, tick);
  if (n !== l) levels.building = n;
  l = levels.hunting;
  n = decayedLevel(l, at.hunting, tick);
  if (n !== l) levels.hunting = n;
  l = levels.crafting;
  n = decayedLevel(l, at.crafting, tick);
  if (n !== l) levels.crafting = n;
  l = levels.healing;
  n = decayedLevel(l, at.healing, tick);
  if (n !== l) levels.healing = n;
  l = levels.teaching;
  n = decayedLevel(l, at.teaching, tick);
  if (n !== l) levels.teaching = n;
}
