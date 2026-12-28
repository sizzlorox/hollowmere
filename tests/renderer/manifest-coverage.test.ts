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
import { placeholderFrameName, placeholderSpecs } from '../../src/renderer/atlas.js';
import { DEFAULT_TREE_SPECIES, resolveGameId } from '../../src/renderer/game-id.js';
import { ANIMAL_SPECIES } from '../../src/sim/animals.js';
import simData from '../../data/sim.json';
import { TREE_STAGE_NAMES, buildEntities } from '../../src/renderer/sim-feed.js';
import { TREE_STAGE_COUNT } from '../../src/sim/ecology-trees.js';
import type { BuildingState } from '../../src/sim/building.js';
import {
  CROP_STAGES,
  cropStage,
  type RenderBuilding,
  type RenderField,
  type SimRenderState,
} from '../../src/worker/render-state.js';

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

  it('no placeholder atlas frame is named like a manifest key (the renderer would take the art for the placeholder)', () => {
    // frame-render draws art only when a command's texture differs from its
    // placeholder name; a shared name silently draws the placeholder forever.
    const keys = new Set(art.keys());
    expect(
      placeholderSpecs()
        .map((s) => s.name)
        .filter((n) => keys.has(n)),
    ).toEqual([]);
  });

  it('a field tile with crop art draws a texture other than its placeholder', () => {
    const entity: PlaceEntity = {
      id: 1,
      tx: 0,
      ty: 0,
      direction: 0,
      action: '',
      kind: 'field',
      crop: 'grain',
      stage: 'ripe',
      season: 'Summer',
    };
    expect(entityArt(art, entity, 0)?.gameId).not.toBe(placeholderFrameName(entity));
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

  it.each(cases)(
    'tree/$species/$stage/$season resolves to itself with its file on disk',
    ({ species, stage, season }) => {
      const key = `tree/${species}/${stage}/${season}`;
      expect(resolvedKey({ kind: 'tree', species, stage, season })).toBe(key);
      expect(existsSync(join(REPO, art.entry(key)!.file))).toBe(true);
    },
  );

  it('no two tree keys share one image file', () => {
    const files = cases.map(({ species, stage, season }) => art.entry(`tree/${species}/${stage}/${season}`)?.file);
    expect(new Set(files).size).toBe(cases.length);
  });
});

describe('animals: every species walks and idles with its own animated art', () => {
  // Wild animals are placed entities (sim-feed, action = behaviour); livestock
  // live in pastures and have art keyed the same way for when they are drawn.
  const LIVESTOCK: string[] = (simData.livestock.species as Array<{ id: string }>).map((s) => s.id);
  const WILD = [...ANIMAL_SPECIES];
  const actionOf = { walk: 'wander', idle: 'feed' } as const;

  const wild = WILD.flatMap((species) => (['walk', 'idle'] as const).map((anim) => ({ species, anim })));
  it.each(wild)(
    'a $species that should $anim draws animal/$species/$anim, animated, file on disk',
    ({ species, anim }) => {
      const key = `animal/${species}/${anim}`;
      const entity: PlaceEntity = {
        id: 1,
        tx: 0,
        ty: 0,
        direction: 2,
        action: actionOf[anim],
        kind: 'animal',
        species,
        season: 'Summer',
      };
      const a = entityArt(art, entity, 0)!;
      expect(a?.gameId).toBe(key);
      const later = entityArt(art, entity, 400)!;
      expect(later.frame, 'the clock moves the frame').not.toEqual(a.frame);
      expect(existsSync(join(REPO, art.entry(key)!.file))).toBe(true);
    },
  );

  const stock = LIVESTOCK.flatMap((species) => ['walk', 'idle'].map((anim) => ({ species, anim })));
  it.each(stock)('livestock animal/$species/$anim resolves to itself with its file on disk', ({ species, anim }) => {
    const key = `animal/${species}/${anim}`;
    expect(resolveGameId((k) => art.entry(k) !== null, { kind: 'animal', species, action: anim })).toBe(key);
    expect(existsSync(join(REPO, art.entry(key)!.file))).toBe(true);
  });

  it('no two animal keys share one image file', () => {
    const keys = [...wild, ...stock].map(({ species, anim }) => `animal/${species}/${anim}`);
    expect(new Set(keys.map((k) => art.entry(k)?.file)).size).toBe(keys.length);
  });
});

describe('buildings A (housing, storage, wood/stone, food): every sim state has its own art', () => {
  // Every state of the sim's building state machine (src/sim/building.ts). The
  // `satisfies` makes a new BuildingState a type error here until it gets art.
  const SIM_STATES = Object.keys({
    planned: 1,
    cleared: 1,
    'materials delivered': 1,
    'under construction': 1,
    active: 1,
    damaged: 1,
    abandoned: 1,
    ruin: 1,
  } satisfies Record<BuildingState, 1>) as BuildingState[];
  const TYPES = [
    'tent',
    'woodenHouse',
    'stoneHouse',
    'stockpileYard',
    'storehouse',
    'cellar',
    'woodcutter',
    'forester',
    'quarry',
    'mine',
    'orchard',
    'pasture',
    'hunterLodge',
    'fisherHut',
    'foragerHut',
    'mill',
    'bakery',
    'smokehouse',
  ];

  /** The manifest key the renderer draws for a sim building, through the real
   *  sim-state -> entity -> art lookup. */
  function drawnKey(typeId: string, simState: string, season: string): string | null {
    const building: RenderBuilding = {
      id: 1,
      typeId,
      x: 0,
      y: 0,
      stage: simState,
      footprint: [],
      hearth: false,
      burning: false,
    };
    const state = {
      villagers: [],
      buildings: [building],
      animals: [],
      fields: [],
      trees: { full: true, tiles: [] },
    } as unknown as SimRenderState;
    const entity = buildEntities(state, season).find((e) => e.kind === 'building')!;
    return resolvedKey(entity);
  }

  const cases = TYPES.flatMap((type) => SIM_STATES.map((simState) => ({ type, simState })));

  it.each(cases)(
    '$type in state "$simState" draws its own $type art for that stage, not a fallback',
    ({ type, simState }) => {
      const key = drawnKey(type, simState, 'Summer');
      expect(key).not.toBeNull();
      const [, drawnType, stage, season] = key!.split('/');
      expect(drawnType).toBe(type);
      expect(season).toBe('Summer');
      // The drawn stage is the sim state itself (in manifest spelling), so no state borrows another's art key.
      expect(stage.replace('-', ' ')).toBe(simState === 'materials delivered' ? 'materials' : simState);
      expect(existsSync(join(REPO, art.entry(key!)!.file))).toBe(true);
    },
  );

  it.each(TYPES)('%s, active in winter, draws its own winter art', (type) => {
    expect(drawnKey(type, 'active', 'Winter')).toBe(`building/${type}/active/Winter`);
  });
});

describe('crops: every crop in data/sim.json x every growth stage has its own art', () => {
  // Read from the sim's own data: a crop added to data/sim.json fails here
  // until it has a manifest key for every stage the renderer is fed.
  const SIM_CROPS: string[] = Object.keys(
    (
      JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8')).agriculture as {
        growingDegreeDaysToMature: Record<string, number>;
      }
    ).growingDegreeDaysToMature,
  );

  /** The manifest key the renderer draws for one tile of a sim field, through
   *  the real growth -> render-state stage -> entity -> art lookup. */
  function drawnKey(crop: string | null, growth: number): string | null {
    const field: RenderField = {
      index: 0,
      crop,
      growth,
      stage: cropStage(crop, growth),
      fallow: crop === null,
      tiles: [{ x: 3, y: 4 }],
    };
    const state = {
      villagers: [],
      buildings: [],
      animals: [],
      fields: [field],
      trees: { full: true, tiles: [] },
    } as unknown as SimRenderState;
    return resolvedKey(buildEntities(state, 'Summer').find((e) => e.kind === 'field')!);
  }

  it('the sim grows at least two crops', () => {
    expect(SIM_CROPS.length).toBeGreaterThanOrEqual(2);
  });

  // Growth at the middle of each stage's quarter, so the stage comes from the sim's own growth value.
  const cases = SIM_CROPS.flatMap((crop) =>
    CROP_STAGES.map((stage, i) => ({ crop, stage, growth: (i + 0.5) / CROP_STAGES.length })),
  );

  it.each(cases)('a $crop field at growth $growth draws crop/$crop/$stage, file on disk', ({ crop, stage, growth }) => {
    const key = drawnKey(crop, growth);
    expect(key).toBe(`crop/${crop}/${stage}`);
    expect(existsSync(join(REPO, art.entry(key!)!.file))).toBe(true);
  });

  it.each(SIM_CROPS)('a %s field just harvested (growth 0) draws its own sown art', (crop) => {
    expect(drawnKey(crop, 0)).toBe(`crop/${crop}/sown`);
  });

  it('a fallow field (no crop, as after a frost kill) draws crop/fallow, file on disk', () => {
    expect(drawnKey(null, 0)).toBe('crop/fallow');
    expect(existsSync(join(REPO, art.entry('crop/fallow')!.file))).toBe(true);
  });

  it('no two crop keys share one image file', () => {
    const keys = [...cases.map(({ crop, stage }) => `crop/${crop}/${stage}`), 'crop/fallow'];
    expect(new Set(keys.map((k) => art.entry(k)?.file)).size).toBe(keys.length);
  });
});

describe('effects: fire and chimney smoke draw from art', () => {
  it.each(['effect/fire', 'effect/smoke'])('%s is an animated manifest entry with its file on disk', (key) => {
    const e = art.entry(key);
    expect(e).not.toBeNull();
    expect(e!.frameData.frameCount).toBeGreaterThan(1);
    expect(existsSync(join(REPO, e!.file))).toBe(true);
  });
});

describe('every building type in data/sim.json has its own art for every state the sim uses', () => {
  // Read from the sim's own data, not a hand-kept list: a building type added
  // to data/sim.json fails here until it has manifest keys for every state.
  const SIM_TYPES: string[] = (
    JSON.parse(readFileSync(join(REPO, 'data', 'sim.json'), 'utf8')).buildings as Array<{ id: string }>
  ).map((b) => b.id);
  const SIM_STATES = Object.keys({
    planned: 1,
    cleared: 1,
    'materials delivered': 1,
    'under construction': 1,
    active: 1,
    damaged: 1,
    abandoned: 1,
    ruin: 1,
  } satisfies Record<BuildingState, 1>) as BuildingState[];

  function drawnKey(typeId: string, simState: string, season: string): string | null {
    const building: RenderBuilding = {
      id: 1,
      typeId,
      x: 0,
      y: 0,
      stage: simState,
      footprint: [],
      hearth: false,
      burning: false,
    };
    const state = {
      villagers: [],
      buildings: [building],
      animals: [],
      fields: [],
      trees: { full: true, tiles: [] },
    } as unknown as SimRenderState;
    return resolvedKey(buildEntities(state, season).find((e) => e.kind === 'building')!);
  }
  const stageKey = (simState: string) =>
    simState === 'materials delivered' ? 'materials' : simState.replace(' ', '-');

  it('the sim defines building types', () => {
    expect(SIM_TYPES.length).toBeGreaterThan(20);
  });

  const cases = SIM_TYPES.flatMap((type) => SIM_STATES.map((simState) => ({ type, simState })));

  it.each(cases)(
    '$type in state "$simState" resolves to building/$type/<that stage>/Summer, file on disk',
    ({ type, simState }) => {
      const key = drawnKey(type, simState, 'Summer');
      expect(key).toBe(`building/${type}/${stageKey(simState)}/Summer`);
      expect(existsSync(join(REPO, art.entry(key!)!.file))).toBe(true);
    },
  );

  it.each(SIM_TYPES)('%s, active in winter, draws its own winter art', (type) => {
    const key = drawnKey(type, 'active', 'Winter');
    expect(key).toBe(`building/${type}/active/Winter`);
    expect(existsSync(join(REPO, art.entry(key!)!.file))).toBe(true);
  });
});
