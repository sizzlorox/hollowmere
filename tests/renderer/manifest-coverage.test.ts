/**
 * Manifest coverage: every subject the sim can put on screen resolves to its
 * OWN manifest entry, not to a fallback (another stage or Summer) and not to
 * the placeholder. Drives the renderer's real lookup (entityArt) over the
 * manifest the app actually bundles (assets/manifest.json composed with every
 * assets/manifest.d fragment), and checks the resolved file is on disk.
 *
 * Art steps extend this file with their own block (trees, buildings, ...).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { ArtManifest, entityArt, type Manifest } from '../../src/renderer/art.js';
import { bundledManifestFragments } from '../../src/renderer/manifest-fragments.js';
import { SEASONS, type PlaceEntity } from '../../src/renderer/frame.js';
import { DEFAULT_TREE_SPECIES } from '../../src/renderer/game-id.js';
import { TREE_STAGE_NAMES } from '../../src/renderer/sim-feed.js';
import { TREE_STAGE_COUNT } from '../../src/sim/ecology-trees.js';

const REPO = resolve(__dirname, '..', '..');
const root: unknown = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.json'), 'utf8'));
const composed = composeManifest(root, bundledManifestFragments());
const art = new ArtManifest(composed.manifest as Manifest);

/** Resolved manifest key for an entity, or null for the placeholder. */
function resolvedKey(e: Partial<PlaceEntity> & Pick<PlaceEntity, 'kind' | 'season'>): string | null {
  const entity: PlaceEntity = { id: 1, tx: 0, ty: 0, direction: 0, action: '', ...e };
  return entityArt(art, entity, 0)?.gameId ?? null;
}

describe('bundled manifest composes', () => {
  it('has no registry errors', () => {
    expect(composed.errors).toEqual([]);
  });
});

describe('trees: every species x stage x season has its own art', () => {
  // The sim tracks no tree species yet (src/sim/ecology-trees.ts: stage only);
  // the renderer draws every tree as DEFAULT_TREE_SPECIES. A species added to
  // the sim must be added here and given art.
  const SPECIES = [DEFAULT_TREE_SPECIES];

  it('the renderer names every age stage the sim models', () => {
    expect(TREE_STAGE_NAMES).toHaveLength(TREE_STAGE_COUNT);
  });

  const cases = SPECIES.flatMap((species) =>
    TREE_STAGE_NAMES.flatMap((stage) => SEASONS.map((season) => ({ species, stage, season }))),
  );

  it.each(cases)('tree/$species/$stage/$season resolves to itself with its file on disk', ({ species, stage, season }) => {
    const key = `tree/${species}/${stage}/${season}`;
    expect(resolvedKey({ kind: 'tree', species, stage, season })).toBe(key);
    expect(existsSync(join(REPO, art.entry(key)!.file))).toBe(true);
  });

  it('no two tree keys share one image file', () => {
    const files = cases.map(({ species, stage, season }) => art.entry(`tree/${species}/${stage}/${season}`)?.file);
    expect(new Set(files).size).toBe(cases.length);
  });
});
