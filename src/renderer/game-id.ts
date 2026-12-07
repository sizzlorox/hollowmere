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
    case 'animation':
      return [gameIdOf(s), gameIdOf({ kind: 'character', variant: s.variant })];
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

/** The art subject of a placed entity. `animation` is the villager animation
 *  (art.ts villagerAnimation) or the animal's action. */
export function entitySubject(e: PlaceEntity, animation: string): ArtSubject {
  switch (e.kind) {
    case 'villager':
      return { kind: 'animation', variant: e.child ? 'villager_child' : 'villager_base', action: animation };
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

/** Counts placeholder draws in one frame and publishes the count, e.g. on
 *  window.Hollowmere, so screenshots and checks can assert "no placeholders". */
export class PlaceholderTally {
  private n = 0;

  begin(): void {
    this.n = 0;
  }

  hit(): void {
    this.n += 1;
  }

  get count(): number {
    return this.n;
  }

  publish(target: Record<string, unknown>): void {
    target.placeholderCount = this.n;
  }
}
