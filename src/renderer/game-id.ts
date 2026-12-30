/**
 * Entity -> manifest key, by convention. Later art steps only add manifest
 * entries; no renderer code changes for a new building, tree, animal or crop.
 *
 * Key convention (assets/manifest.json `assets` keys):
 *
 *   terrain/<type>/<season>               terrain/grass/Summer
 *   building/<type>/<stage>/<season>      building/woodenHouse/active/Winter
 *   tree/<species>/<stage>/<season>       tree/pine/mature/Autumn
 *   character/<variant>                   character/villager_base (static, 8 dirs)
 *   animation/<variant>/<action>          animation/villager_base/walk
 *   animal/<species>/<action>             animal/deer/idle
 *   crop/<crop>/<stage>                   crop/grain/ripe
 *   crop/fallow                           a field with nothing growing
 *
 * Fallbacks, in order, when the exact key is not in the manifest:
 *   1. a missing season falls back to Summer;
 *   2. a missing stage falls back to the nearest stage in STAGE_ORDER (same
 *      season first, then Summer); ties go to the older stage;
 *   3. a missing animation falls back to character/<variant>, a missing
 *      animal action to animal/<species>/idle;
 *   4. otherwise null: the renderer draws the placeholder and counts it
 *      (window.Hollowmere.placeholderCount).
 *
 * Pure: no PixiJS, no DOM.
 */
import type { PlaceEntity } from './frame.js';
import simData from '../../data/tuning.js';

export type ArtSubject =
  | { kind: 'terrain'; type: string; season: string }
  | { kind: 'building'; type: string; stage: string; season: string }
  | { kind: 'tree'; species: string; stage: string; season: string }
  | { kind: 'character'; variant: string }
  | { kind: 'animation'; variant: string; action: string }
  | { kind: 'animal'; species: string; action: string }
  | { kind: 'crop'; crop: string; stage: string }
  | { kind: 'fallow' };

/** Season every seasonal asset must exist in; the fallback for the others. */
export const FALLBACK_SEASON = 'Summer';

/** The sim does not model tree species yet: every tree draws as this one. */
export const DEFAULT_TREE_SPECIES = 'pine';

/**
 * Stage orders for "nearest stage". Each inner list is a group: a stage only
 * falls back to stages in its own group, so a pegged-out building site
 * (planned, cleared) never borrows a finished building's art.
 */
export const STAGE_ORDER: Readonly<Record<'building' | 'tree' | 'crop', ReadonlyArray<ReadonlyArray<string>>>> = {
  building: [
    ['planned', 'cleared'],
    ['materials', 'under-construction', 'active', 'damaged', 'abandoned', 'ruin'],
  ],
  // Matches sim-feed TREE_STAGE_NAMES (ecology stages 0..5).
  tree: [['seedling', 'sapling', 'young', 'mature', 'old', 'ancient']],
  crop: [['sown', 'sprouting', 'growing', 'ripe']],
};

/** The exact manifest key for a subject (no fallback). */
export function gameIdOf(s: ArtSubject): string {
  switch (s.kind) {
    case 'terrain':
      return `terrain/${s.type}/${s.season}`;
    case 'building':
      return `building/${s.type}/${s.stage}/${s.season}`;
    case 'tree':
      return `tree/${s.species}/${s.stage}/${s.season}`;
    case 'character':
      return `character/${s.variant}`;
    case 'animation':
      return `animation/${s.variant}/${s.action}`;
    case 'animal':
      return `animal/${s.species}/${s.action}`;
    case 'crop':
      return `crop/${s.crop}/${s.stage}`;
    case 'fallow':
      return 'crop/fallow';
  }
}

/** Stages of `kind` ordered by distance from `stage` (excluding it), nearest
 *  first, older first on a tie; empty for a stage outside every group. */
function nearestStages(kind: keyof typeof STAGE_ORDER, stage: string): string[] {
  const group = STAGE_ORDER[kind].find((g) => g.includes(stage));
  if (!group) return [];
  const at = group.indexOf(stage);
  const out: string[] = [];
  for (let d = 1; d < group.length; d++) {
    if (at + d < group.length) out.push(group[at + d]);
    if (at - d >= 0) out.push(group[at - d]);
  }
  return out;
}

function seasonsFor(season: string): string[] {
  return season === FALLBACK_SEASON ? [season] : [season, FALLBACK_SEASON];
}

/** Every key to try for a subject, best first. */
export function candidateKeys(s: ArtSubject): string[] {
  switch (s.kind) {
    case 'terrain':
      return seasonsFor(s.season).map((season) => gameIdOf({ ...s, season }));
    case 'building':
    case 'tree':
    case 'crop': {
      const stages = [s.stage, ...nearestStages(s.kind, s.stage)];
      if (s.kind === 'crop') return stages.map((stage) => gameIdOf({ ...s, stage }));
      const out: string[] = [];
      for (const stage of stages) {
        for (const season of seasonsFor(s.season)) out.push(gameIdOf({ ...s, stage, season }));
      }
      return out;
    }
    case 'character':
    case 'fallow':
      return [gameIdOf(s)];
    case 'animation': {
      // A variant's own body beats the base's action: a child that has no chop
      // stands as a child rather than chopping as an adult.
      const keys = [gameIdOf(s), gameIdOf({ ...s, action: 'idle' }), gameIdOf({ ...s, variant: BASE_VILLAGER })];
      keys.push(
        gameIdOf({ kind: 'character', variant: s.variant }),
        gameIdOf({ kind: 'character', variant: BASE_VILLAGER }),
      );
      return [...new Set(keys)];
    }
    case 'animal':
      return s.action === 'idle' ? [gameIdOf(s)] : [gameIdOf(s), gameIdOf({ ...s, action: 'idle' })];
  }
}

/** The best manifest key for a subject, or null (draw the placeholder). */
export function resolveGameId(has: (key: string) => boolean, s: ArtSubject): string | null {
  for (const key of candidateKeys(s)) if (has(key)) return key;
  return null;
}

/** Animal behaviours (src/sim/animals.ts ANIMAL_BEHAVIOURS) that move the
 *  animal across tiles; every other behaviour stands still. */
const MOVING_BEHAVIOURS: ReadonlySet<string> = new Set(['wander', 'flee']);

/** The animation an animal plays for its sim behaviour (PlaceEntity.action):
 *  walk while it wanders or flees, idle while it feeds, breeds or does
 *  anything the renderer does not know yet. */
export function animalAnimation(behaviour: string): 'walk' | 'idle' {
  return MOVING_BEHAVIOURS.has(behaviour) ? 'walk' : 'idle';
}

/** Animations a villager plays while working; each has art for the base
 *  villager and every working variant (assets/manifest.d/villager-work.json,
 *  chop in villager-slice/villager-variants). */
export const WORK_ANIMATIONS = ['chop', 'build', 'farm', 'gather', 'fish', 'carry'] as const;
export type WorkAnimation = (typeof WORK_ANIMATIONS)[number];
export type VillagerAnimation = WorkAnimation | 'walk' | 'idle';

/** Marks the plan action whose look depends on the villager's work skill. */
export const BY_WORK_SKILL = 'by-work-skill';

/**
 * What a villager standing still looks like for every plan action id the sim
 * emits (src/sim/settlement.ts MIND_ACTION_IDS), plus the feed's 'idle' for an
 * empty plan. 'idle' here is a decision, not a gap: the action has no visible
 * work (eating, sleeping, travel that has not started). Moving villagers walk
 * (or carry) whatever the action. tests/art/villager-work.test.ts fails when
 * the sim gains an action this map does not decide.
 */
export const ACTION_ANIMATION: Readonly<Record<string, VillagerAnimation | typeof BY_WORK_SKILL>> = {
  idle: 'idle',
  'go home': 'idle',
  'eat stored food': 'idle',
  'forage for food': 'gather',
  // Stooping to the bucket, at the well or the bank and in a bucket line.
  'drink water': 'gather',
  'pass buckets': 'gather',
  'warm by hearth': 'idle',
  'find shelter': 'idle',
  'sleep at home': 'idle',
  'spend the evening at home': 'idle',
  'rest where you stand': 'idle',
  'work at job': BY_WORK_SKILL,
  'visit friends': 'idle',
  'drink at the tavern': 'idle',
  'look for work': 'idle',
  'seek a home': 'idle',
  recover: 'idle',
};

/**
 * The pose of 'work at job' by the skill practised (src/sim/skills-social.ts
 * ALL_SKILLS). Crafting is bench hammering; healing is gathering herbs.
 * Hunting is worked at the hunter's lodge (jobs.ts), where the worker dresses
 * the catch: crouched, as in the gather pose. It was idle, so every hunter
 * stood all day at the lodge under a filling work bar
 * (tests/renderer/job-work-poses.test.ts). Teaching posts no job (no school
 * worker), so it stays an explicit idle. Fishing and foraging are not skills
 * but look like themselves (data/tuning.ts gathering.huts `work`).
 */
export const WORK_ANIMATION: Readonly<Record<string, VillagerAnimation>> = {
  farming: 'farm',
  woodcutting: 'chop',
  building: 'build',
  hunting: 'gather',
  crafting: 'build',
  healing: 'gather',
  teaching: 'idle',
  fishing: 'fish',
  foraging: 'gather',
};

/** The animation for a villager standing at a plan action, practising `work`
 *  at 'work at job'. Anything unknown stands idle. */
export function actionAnimation(action: string, work?: string): VillagerAnimation {
  const a = ACTION_ANIMATION[action];
  if (a === undefined) return 'idle';
  if (a === BY_WORK_SKILL) return (work !== undefined && WORK_ANIMATION[work]) || 'idle';
  return a;
}

/** The base villager every variant derives from (assets/manifest.d/villager-slice.json). */
export const BASE_VILLAGER = 'villager_base';
/** The travelling trader's own look: hat, red cloak and pack. */
export const TRADER = 'villager_trader';
/** Villagers younger than this are children (data/tuning.ts lifecycle). */
export const CHILD_MAX_YEARS: number = simData.lifecycle.childMaxYears;
/** Villagers this old or older are elders (data/tuning.ts lifecycle). */
export const ELDER_MIN_YEARS: number = simData.lifecycle.elderMinYears;
/** Below this health (needs.health, 0..1) a villager is drawn sick. */
export const SICK_HEALTH = 0.35;

/** Adult outfits by sex (assets/manifest.d/villager-variants.json). The
 *  sexes never share an outfit, so clothing tells men and women apart until a
 *  dedicated female body is generated. */
export const VILLAGER_OUTFITS = {
  male: [BASE_VILLAGER, 'villager_moss'],
  female: ['villager_woad', 'villager_madder'],
} as const satisfies Record<'male' | 'female', readonly string[]>;

/** What decides a villager's look: PlaceEntity's villager fields. */
export interface VillagerLook {
  id: number;
  ageYears?: number;
  sex?: string;
  health?: number;
  /** Set by older feeds that only know "child or not". */
  child?: boolean;
}

/** The art variant of a villager, most visible trait first: child (smaller),
 *  sick (pale, slower), elder (stooped, grey), else an adult outfit of the
 *  villager's sex, fixed per villager by id. No look data: the base villager. */
export function villagerVariant(v: VillagerLook): string {
  if (v.child || (v.ageYears !== undefined && v.ageYears < CHILD_MAX_YEARS)) return 'villager_child';
  if (v.health !== undefined && v.health < SICK_HEALTH) return 'villager_sick';
  if (v.ageYears !== undefined && v.ageYears >= ELDER_MIN_YEARS) return 'villager_elder';
  if (v.sex !== 'male' && v.sex !== 'female') return BASE_VILLAGER;
  const outfits = VILLAGER_OUTFITS[v.sex];
  return outfits[outfitHash(v.id) % outfits.length];
}

/** Spreads villager ids over outfits. Not id parity: the founders alternate
 *  sex by id, so parity would dress every man alike and every woman alike. */
function outfitHash(id: number): number {
  return (Math.imul(Math.floor(id), 0x9e3779b1) >>> 0) >>> 16;
}

/** Whether a placed entity is drawn. A villager asleep at home, or spending
 *  the evening in its house, is indoors: its home tile is beside the house, so
 *  drawing it there showed sleepers standing in the street. It stays in the
 *  entity list, so follow and click-to-inspect still find it. */
export function isDrawn(e: Pick<PlaceEntity, 'kind' | 'asleep' | 'indoors'>): boolean {
  return !(e.kind === 'villager' && (e.asleep === true || e.indoors === true));
}

/** The art subject of a placed entity. `animation` is the villager animation
 *  (art.ts villagerAnimation) or the animal's action. */
export function entitySubject(e: PlaceEntity, animation: string): ArtSubject {
  switch (e.kind) {
    case 'villager':
      return { kind: 'animation', variant: villagerVariant(e), action: animation };
    case 'trader':
      return { kind: 'animation', variant: TRADER, action: animation };
    case 'animal':
      return { kind: 'animal', species: e.species ?? 'unknown', action: animation || 'idle' };
    case 'tree':
      return { kind: 'tree', species: e.species ?? DEFAULT_TREE_SPECIES, stage: e.stage ?? 'mature', season: e.season };
    case 'building':
      return { kind: 'building', type: e.buildingType ?? 'unknown', stage: e.stage ?? 'active', season: e.season };
    case 'field':
      if (!e.crop || e.stage === 'fallow') return { kind: 'fallow' };
      return { kind: 'crop', crop: e.crop, stage: e.stage ?? 'growing' };
  }
}

/** The exact manifest key of an entity (no fallback); villagers as `animation`. */
export function entityGameId(e: PlaceEntity, animation = 'idle'): string {
  return gameIdOf(entitySubject(e, animation));
}

/** Per-frame draw count and draws per key. The frame being drawn fills one
 *  map; publish() swaps it with the last published one, so the published
 *  `keys` function always reads a whole frame and nothing is allocated per
 *  frame except on read. */
class KeyTally {
  private n = 0;
  private drawing = new Map<string, number>();
  private shown = new Map<string, number>();
  /** Draws per key in the last published frame, sorted by key. */
  readonly keys = (): Record<string, number> =>
    Object.fromEntries([...this.shown].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

  begin(): void {
    this.n = 0;
    this.drawing.clear();
  }

  protected add(key: string): void {
    this.n += 1;
    this.drawing.set(key, (this.drawing.get(key) ?? 0) + 1);
  }

  get count(): number {
    return this.n;
  }

  protected swap(): void {
    [this.shown, this.drawing] = [this.drawing, this.shown];
  }
}

/** Counts placeholder draws in one frame and publishes the count and the
 *  keys that fell back (window.Hollowmere.placeholderCount and
 *  placeholderKeys()), so screenshots and checks can assert "no placeholders"
 *  and say which art was missing. */
export class PlaceholderTally extends KeyTally {
  /** Record one placeholder draw in place of manifest key `gameId`. */
  hit(gameId: string): void {
    this.add(gameId);
  }

  publish(target: Record<string, unknown>): void {
    this.swap();
    target.placeholderCount = this.count;
    target.placeholderKeys = this.keys;
  }
}

/** Counts art draws in one frame whose manifest entry is a stand-in (made
 *  without a paid generation, `standIn: true`; scripts/stand-ins.js) and
 *  publishes it as window.Hollowmere.standInCount, with the stand-in keys
 *  drawn as standInKeys(), for the screenshot reports. */
export class StandInTally extends KeyTally {
  /** Record one art draw of manifest key `gameId`. */
  drew(art: { entry(gameId: string): { standIn?: boolean } | null }, gameId: string): void {
    if (art.entry(gameId)?.standIn === true) this.add(gameId);
  }

  publish(target: Record<string, unknown>): void {
    this.swap();
    target.standInCount = this.count;
    target.standInKeys = this.keys;
  }
}
