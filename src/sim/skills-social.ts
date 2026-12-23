/**
 * Skills, education, relationships, mood and gossip.
 *
 * - Skills (farming, woodcutting, building, hunting, crafting, healing,
 *   teaching) live as levels on `Villager.skills` (0..1, the same levels
 *   construction.ts already uses for build speed). Practice raises a skill
 *   through experience; idling decays it slowly. Levels raise work speed
 *   (`speedFactor`) and output quality (`qualityFactor`); educated adults
 *   work faster (`educationSpeedBonus`).
 * - Relationships: affinity scores (-1..1) between villagers, bumped when they
 *   meet (more at a gathering place) and each hour coworkers work side by
 *   side (down, towards rivalry, when their diligence clashes). Family ties
 *   (spouse, parent, child, sibling) name a relationship whatever its affinity.
 * - Mood: recent events (festivals, gatherings, work variety, good and bad
 *   events) push a 0..1 mood score around a 0.5 baseline; events fade out of
 *   the memory window.
 * - Gossip: when two villagers meet they exchange everything they know
 *   (`knowledge.ts`), so information spreads with no telepathy.
 *
 * All tuning comes from `data/sim.json` (`skills`). Deterministic: pure
 * functions of inputs and ticks, no Math.random, no Date.now, entity-id
 * order iteration.
 */

import simData from '../../data/sim.json';
import { Entity, World } from './ecs.js';
import { Villager } from './villager.js';
import {
  type KnowledgeComponent,
  createKnowledge,
  gossipFrom,
  know,
  observe,
  tell,
} from './knowledge.js';

export type SkillId =
  | 'farming'
  | 'woodcutting'
  | 'building'
  | 'hunting'
  | 'crafting'
  | 'healing'
  | 'teaching';

/** Every skill tracked by the simulation, in a fixed deterministic order. */
export const ALL_SKILLS: readonly SkillId[] = [
  'farming',
  'woodcutting',
  'building',
  'hunting',
  'crafting',
  'healing',
  'teaching',
];

interface SimSkills {
  xpPerPracticeTick: number;
  xpToNextLevel: number;
  levelStep: number;
  decayPerTickUnpracticed: number;
  decayGracePeriodTicks: number;
  minLevel: number;
  maxLevel: number;
  speedFactorPerLevel: number;
  qualityFactorPerLevel: number;
  educationSpeedBonus: number;
  affinityMeetBonus: number;
  affinityGatheringBonus: number;
  /** Coworkers whose diligence differs by more than this grate on each other:
   *  working side by side lowers their affinity instead of raising it. */
  coworkerClashDiligenceGap: number;
  /** Affinity at or above which an unrelated villager is a friend. */
  friendAffinity: number;
  /** Affinity at or below which an unrelated villager is a rival. */
  rivalAffinity: number;
  /** Base strength of a family tie, before any affinity earned by meeting. */
  familyBond: Record<FamilyTie, number>;
  moodEventMemoryTicks: number;
}

/** A tie of blood or marriage, as the genealogy records it. */
export type FamilyTie = 'spouse' | 'parent' | 'child' | 'sibling';
/** What one villager is to another, as the inspector names it. */
export type RelationshipKind = FamilyTie | 'friend' | 'rival' | 'acquaintance';

const skills = (simData as unknown as { skills: SimSkills }).skills;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

const clamp01 = (value: number): number => clamp(value, 0, 1);

/** What `other` is to a villager: a family tie names it whatever the
 *  affinity; otherwise affinity makes a friend, a rival or an acquaintance. */
export function relationshipKind(affinity: number, family: FamilyTie | null): RelationshipKind {
  if (family !== null) return family;
  if (affinity >= skills.friendAffinity) return 'friend';
  if (affinity <= skills.rivalAffinity) return 'rival';
  return 'acquaintance';
}

/** Strength of a relationship in -1..1: affinity earned by meeting, but a
 *  family tie is never weaker than its kind's base bond. */
export function relationshipStrength(affinity: number, family: FamilyTie | null): number {
  const a = clamp(Number.isFinite(affinity) ? affinity : 0, -1, 1);
  return family === null ? a : Math.max(a, skills.familyBond[family]);
}

/** A skill's level after one tick of decay, given the tick it was last
 *  practiced: unchanged while within the grace period or already at the
 *  floor (clamping would put it straight back), else one step down. */
function decayedLevel(level: number, practicedAt: number, tick: number): number {
  const { minLevel, maxLevel } = skills;
  if (level === minLevel && minLevel <= maxLevel) return level;
  if (tick - practicedAt <= skills.decayGracePeriodTicks) return level;
  return clamp(level - skills.decayPerTickUnpracticed, minLevel, maxLevel);
}

/** The skills SkillSocialSystem.decay names one by one. Adding a SkillId
 *  without decaying it there fails to compile here. */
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

/** Work speed multiplier (>= 1) for skill `level` in 0..1: an unskilled villager
 *  works at 1, a master at 1 + `skills.speedFactorPerLevel`. */
export function skillSpeedFactor(level: number): number {
  return 1 + clamp01(level) * skills.speedFactorPerLevel;
}

/** Zeroed skill record for a fresh villager. */
function zeroSkills(): Record<SkillId, number> {
  return {
    farming: 0,
    woodcutting: 0,
    building: 0,
    hunting: 0,
    crafting: 0,
    healing: 0,
    teaching: 0,
  };
}

/** Experience and last-practice tick per skill. */
export class SkillPracticeComponent {
  xp: Record<SkillId, number>;
  practicedAt: Record<SkillId, number>;
  constructor(...args: unknown[]) {
    const [source] = args as [Partial<SkillPracticeComponent> | undefined];
    this.xp = { ...zeroSkills(), ...(source?.xp ?? {}) };
    this.practicedAt = { ...zeroSkills(), ...(source?.practicedAt ?? {}) };
  }
}

/** Formal education (e.g. attended school). Schooled adults work faster. */
export class EducationComponent {
  educated = false;
  educatedAt: number | null = null;
  constructor(...args: unknown[]) {
    const [source] = args as [Partial<EducationComponent> | undefined];
    if (source?.educated !== undefined) {
      this.educated = Boolean(source.educated);
      this.educatedAt = source.educatedAt ?? null;
    }
  }
}

/** Affinity scores and meeting history between villagers. */
export class RelationshipsComponent {
  /** Other entity id -> affinity in -1..1. */
  affinity: Record<Entity, number> = {};
  /** Other entity id -> last meeting tick. */
  metAt: Record<Entity, number> = {};
}

export interface MoodEvent {
  readonly tick: number;
  readonly kind: 'festival' | 'gathering' | 'tavern' | 'variety' | 'event';
  readonly intensity: number; // -1..1
}

export class MoodComponent {
  mood = 0.5;
  events: MoodEvent[] = [];
  constructor(...args: unknown[]) {
    const [source] = args as [Partial<MoodComponent> | undefined];
    if (source?.mood !== undefined) {
      this.mood = clamp01(source.mood);
    }
    this.events = source?.events ? [...source.events] : [];
  }
}

/**
 * Skill and social system. One instance per world; tick it once per game
 * minute (decay) and call practice/meet/recordEvent as villagers act.
 */
export class SkillSocialSystem {
  /** Practice `skill` for `dtTicks` game minutes by `entity`. Experience
   * converts into skill levels (capped at maxLevel); `practicedAt` is set
   * so the skill is not considered idle this tick. Returns the new level. */
  practice(
    world: World,
    entity: Entity,
    skill: SkillId,
    tick: number,
    dtTicks: number = 1,
  ): number {
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    if (!Number.isFinite(dtTicks) || dtTicks < 0) {
      throw new RangeError(`skills: dtTicks must be a finite non-negative number, got ${dtTicks}`);
    }
    const villager = world.getComponent(entity, Villager);
    if (!villager || villager.dead) {
      return 0;
    }
    let practice = world.getComponent(entity, SkillPracticeComponent);
    if (!practice) {
      practice = world.addComponent(entity, SkillPracticeComponent, {});
    }
    // Locals, one read and one write per field: every worker practices every
    // game minute, and a property access under a changing key is slow.
    let xp = practice.xp[skill] + skills.xpPerPracticeTick * dtTicks;
    let level = villager.skills[skill];
    while (xp >= skills.xpToNextLevel) {
      xp -= skills.xpToNextLevel;
      level = Math.min(skills.maxLevel, level + skills.levelStep);
    }
    practice.xp[skill] = xp;
    level = clamp01(level);
    villager.skills[skill] = level;
    practice.practicedAt[skill] = tick;
    return level;
  }

  /** Decay every skill that was not practiced on `tick`. Skills practiced
   * this tick are spared; skills idle longer than the grace period decay.
   * Levels never fall below minLevel. */
  decay(world: World, tick: number): void {
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    // Every skill by name, not `levels[skill]` over ALL_SKILLS: this runs for
    // every villager every game minute, and a property read under a changing
    // key is several times slower. DECAYED_SKILLS is checked against SkillId.
    for (const [, villager, practice] of world.query(Villager, SkillPracticeComponent)) {
      if (villager.dead) continue;
      const levels = villager.skills;
      const at = practice.practicedAt;
      let l: number;
      let n: number;
      l = levels.farming; n = decayedLevel(l, at.farming, tick); if (n !== l) levels.farming = n;
      l = levels.woodcutting; n = decayedLevel(l, at.woodcutting, tick); if (n !== l) levels.woodcutting = n;
      l = levels.building; n = decayedLevel(l, at.building, tick); if (n !== l) levels.building = n;
      l = levels.hunting; n = decayedLevel(l, at.hunting, tick); if (n !== l) levels.hunting = n;
      l = levels.crafting; n = decayedLevel(l, at.crafting, tick); if (n !== l) levels.crafting = n;
      l = levels.healing; n = decayedLevel(l, at.healing, tick); if (n !== l) levels.healing = n;
      l = levels.teaching; n = decayedLevel(l, at.teaching, tick); if (n !== l) levels.teaching = n;
    }
  }

  /** Mark `entity` as formally educated (e.g. attended school). */
  educate(world: World, entity: Entity, tick: number): EducationComponent {
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    let education = world.getComponent(entity, EducationComponent);
    if (!education) {
      education = world.addComponent(entity, EducationComponent, {});
    }
    education.educated = true;
    education.educatedAt = tick;
    return education;
  }

  /** Work speed multiplier (>= 1) for skill `level`; educated adults work faster. */
  speedFactor(level: number, educated = false): number {
    const factor = skillSpeedFactor(level);
    return educated ? factor * (1 + skills.educationSpeedBonus) : factor;
  }

  /** Output quality multiplier (>= 1) for skill `level`. */
  qualityFactor(level: number): number {
    return 1 + clamp01(level) * skills.qualityFactorPerLevel;
  }

  private relationships(world: World, entity: Entity): RelationshipsComponent {
    return (
      world.getComponent(entity, RelationshipsComponent) ??
      world.addComponent(entity, RelationshipsComponent, {})
    );
  }

  /**
   * Two villagers meet. Affinity moves up for both (more at a gathering
   * place) and the meeting tick is recorded for both. Returns the bump
   * applied. Silent on dead or missing villagers.
   */
  meet(
    world: World,
    a: Entity,
    b: Entity,
    tick: number,
    atGatheringPlace = false,
  ): number {
    if (a === b || !world.isAlive(a) || !world.isAlive(b)) {
      return 0;
    }
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    const bonus = atGatheringPlace
      ? skills.affinityGatheringBonus
      : skills.affinityMeetBonus;
    this.bond(world, a, b, bonus, tick);
    return bonus;
  }

  /** Move the affinity of `a` and `b` for each other by `delta` (kept in
   *  -1..1) and record that they met on `tick`. */
  private bond(world: World, a: Entity, b: Entity, delta: number, tick: number): void {
    const ra = this.relationships(world, a);
    const rb = this.relationships(world, b);
    ra.affinity[b] = clamp((ra.affinity[b] ?? 0) + delta, -1, 1);
    rb.affinity[a] = clamp((rb.affinity[a] ?? 0) + delta, -1, 1);
    ra.metAt[b] = tick;
    rb.metAt[a] = tick;
  }

  /**
   * An hour's work side by side: every pair within a crew (villagers at work
   * at the same workplace) meets. Like-minded coworkers grow fond of each
   * other; a diligent and an idle one, whose diligence differs by more than
   * `coworkerClashDiligenceGap`, grate and drift towards rivalry. Call it
   * once per game hour, not per tick.
   */
  workTogether(world: World, crews: ReadonlyArray<ReadonlyArray<Entity>>, tick: number): void {
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    for (const crew of crews) {
      for (let i = 0; i < crew.length; i++) {
        const a = crew[i]!;
        const va = world.getComponent(a, Villager);
        if (!va || va.dead) continue;
        for (let j = i + 1; j < crew.length; j++) {
          const b = crew[j]!;
          if (a === b) continue;
          const vb = world.getComponent(b, Villager);
          if (!vb || vb.dead) continue;
          const gap = Math.abs(va.traits.diligence - vb.traits.diligence);
          this.bond(world, a, b, skills.affinityMeetBonus * (1 - gap / skills.coworkerClashDiligenceGap), tick);
        }
      }
    }
  }

  /**
   * Gossip between two knowledge sets: everything known by either agent
   * becomes known by both, marked 'told' and stamped with `tick`. Only
   * facts an agent actually knows are passed on — no telepathy.
   */
  exchangeGossip(
    knowA: KnowledgeComponent,
    knowB: KnowledgeComponent,
    tick: number,
  ): void {
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    gossipFrom(knowA, knowB, tick);
    gossipFrom(knowB, knowA, tick);
  }

  /**
   * Record a mood event for `entity` (festival, gathering, work variety, or
   * any recent event). Events older than the memory window no longer affect
   * mood.
   */
  recordEvent(
    world: World,
    entity: Entity,
    tick: number,
    kind: MoodEvent['kind'],
    intensity: number,
  ): void {
    if (!Number.isFinite(tick) || tick < 0) {
      throw new RangeError(`skills: tick must be a finite non-negative number, got ${tick}`);
    }
    if (!world.isAlive(entity)) {
      return;
    }
    let mood = world.getComponent(entity, MoodComponent);
    if (!mood) {
      mood = world.addComponent(entity, MoodComponent, {});
    }
    mood.events.push({
      tick,
      kind,
      intensity: Number.isFinite(intensity) ? clamp(intensity, -1, 1) : 0,
    });
    const cutoff = tick - skills.moodEventMemoryTicks;
    mood.events = mood.events.filter((e) => e.tick >= cutoff);
  }

  /**
   * Mood score in 0..1: 0.5 baseline, moved by recent events (older events
   * count less) within the memory window. Returns 0.5 when nothing is
   * recent.
   */
  moodScore(world: World, entity: Entity, nowTick: number): number {
    if (!Number.isFinite(nowTick) || nowTick < 0) {
      throw new RangeError(
        `skills: nowTick must be a finite non-negative number, got ${nowTick}`,
      );
    }
    const mood = world.getComponent(entity, MoodComponent);
    if (!mood) {
      return 0.5;
    }
    // One pass, no filtered copy: the skills system calls this for every
    // villager every game minute.
    const window = skills.moodEventMemoryTicks;
    let recent = 0;
    let weighted = 0;
    for (const e of mood.events) {
      const age = nowTick - e.tick;
      if (!(age <= window)) continue;
      recent += 1;
      weighted += e.intensity * (1 - age / window);
    }
    if (recent === 0) {
      return 0.5;
    }
    return clamp01(0.5 + weighted / recent);
  }
}

/** Learn a fact through direct observation (re-exported for tests). */
export { createKnowledge, know, observe, tell };
export type { KnowledgeComponent };
