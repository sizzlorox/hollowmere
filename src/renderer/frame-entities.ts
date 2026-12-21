/**
 * The entity half of a frame (frame.ts): culled, depth-sorted draw commands
 * for trees, buildings, fields, animals and villagers.
 *
 * Everything about an entity but its screen position, its animation frame
 * and the selection tint is fixed for the life of the entity object, and the
 * sim feed hands the renderer new objects only with a new state (every 300
 * ms; the renderer draws 40-250 frames in between). So that work is done once
 * per entity object (EntityPrep): sprite key, placeholder, art key and pivot,
 * depth, disrepair tint, and whether its art animates. The entities in view
 * are kept in draw order while the camera range and the entity list hold, so
 * a frame under a still camera neither re-resolves nor re-sorts them.
 *
 * Measured on the 4x-throttled 500-villager bench (docs/devlog/41-p1-entity-state.md):
 * the slowest 1% of frames there are ordinary frames stretched by the
 * throttle, so p1 follows the work done in every frame.
 *
 * Pure: no PixiJS, no DOM.
 */

import type { World } from '../sim/worldgen.js';
import { TILE_HEIGHT, TILE_WIDTH, depthKey } from './iso.js';
import { entityArt, entityArtAnimates, type ArtLookup, type SpriteArt } from './art.js';
import { isDrawn } from './game-id.js';
import { buildingFootprint, placeholderFrameName, placeholderSpecs, type PlaceholderSpec } from './atlas.js';
import { EntityChunks, type TileRange } from './culling.js';
import type { FrameCache } from './frame-cache.js';
import { worldToScreenFoot } from './frame-floor.js';
import { LAYER_ENTITY, type DrawCommand, type EntityKind, type PlaceEntity } from './frame-types.js';

/** Every entity draws above every floor tile and cliff. */
const ENTITY_DEPTH_BASE = depthKey(0, 0, LAYER_ENTITY);
/** Draw order among entities whose foot rows tie: a villager on a tree's or a
 *  building's front row stands in front of it. */
const ENTITY_SUBLAYER: Record<EntityKind, number> = { field: -0.5, building: 0, tree: 1, animal: 2, villager: 3 };
const SUBLAYERS = 4;

/** Placeholder pivot by frame name: the spec's foot pixel lands on the tile
 *  centre, half a tile right and down of the floor sprite's top-left. Made
 *  once (pure; the atlas draws the same specs), not per entity per frame. */
const PLACEHOLDER_ANCHORS: ReadonlyMap<string, [number, number]> = new Map(
  placeholderSpecs().map((s: PlaceholderSpec) => [s.name, [s.foot[0] - TILE_WIDTH / 2, s.foot[1] - TILE_HEIGHT / 2]]),
);
const NO_ANCHOR: [number, number] = [0, 0];

function placeholderAnchor(name: string): [number, number] {
  return PLACEHOLDER_ANCHORS.get(name) ?? NO_ANCHOR;
}

/** Tint for a building that is no longer in good repair. */
const BUILDING_STAGE_TINT: Readonly<Record<string, number>> = {
  damaged: 0xd8b8a0,
  abandoned: 0xa0a0a0,
  ruin: 0x808080,
};

/** Stages whose manifest key is an alias of another stage's picture
 *  (building-manifest.js: abandoned is the damaged state), so only the tint
 *  tells them apart. */
const ALIASED_STAGES: ReadonlySet<string> = new Set(['abandoned']);

/**
 * Tint for a building at `stage` drawn with manifest key `gameId` (null: the
 * placeholder). Disrepair is tinted only where the art does not show it: on a
 * placeholder, on art borrowed from another stage, or on an aliased stage.
 */
export function buildingStageTint(stage: string, gameId: string | null): number {
  const tint = BUILDING_STAGE_TINT[stage];
  if (tint === undefined) return 0xffffff;
  const ownArt = gameId !== null && gameId.split('/')[2] === stage && !ALIASED_STAGES.has(stage);
  return ownArt ? 0xffffff : tint;
}

/**
 * zIndex of an entity whose front-most foot tile is (fx, fy); fractional while
 * gliding between tiles.
 *
 * Order is foot position, then layer: first the foot's screen row (fx + fy,
 * the "y" of the foot on screen), then the entity layer, then the foot's
 * screen column (fx - fy). The layer comes before the column on purpose: a 2x2
 * house sorts on its front corner, and a villager beside its front face can
 * share that corner's row while having a smaller column; the layer keeps it in
 * front, as the brief requires. Objects on the same row never overlap, so the
 * column only makes the order stable.
 */
export function entityDepth(fx: number, fy: number, kind: EntityKind): number {
  const column = (fx - fy + 4096) / 8192; // 0..1
  return ENTITY_DEPTH_BASE + (fx + fy) * SUBLAYERS + ENTITY_SUBLAYER[kind] + column * 0.5;
}

/** Front-most foot tile of an entity: a building sorts on its footprint's front edge. */
function frontTile(e: PlaceEntity): { fx: number; fy: number } {
  if (e.kind !== 'building') return { fx: e.tx, fy: e.ty };
  const { w, h } = buildingFootprint(e.buildingType);
  return { fx: e.tx + w - 1, fy: e.ty + h - 1 };
}

/** What a frame draws for one entity object, made once per object. */
interface EntityPrep {
  readonly e: PlaceEntity;
  readonly key: string;
  readonly zIndex: number;
  readonly placeholder: string;
  /** Elevation the entity is drawn lifted by (0 on flat terrain art). */
  readonly elevation: number;
  /** The art, when it does not change with time; null when there is none. */
  readonly still: SpriteArt | null;
  /** The art animates: entityArt runs each frame for the current frame. */
  readonly animates: boolean;
  /** Tint when not selected (disrepair; see buildingStageTint). */
  readonly stageTint: number;
}

/** Preps and the last frame's sorted view, valid for one world and one art
 *  lookup (or none); one per FrameCache. */
class EntityMemo {
  readonly preps = new WeakMap<PlaceEntity, EntityPrep | null>();
  /** The last `within` list and the drawn preps from it in draw order. */
  inView: readonly PlaceEntity[] | null = null;
  sorted: readonly EntityPrep[] = [];
  constructor(
    readonly world: World,
    readonly art: ArtLookup | null,
  ) {}
}

const MEMOS = new WeakMap<FrameCache, EntityMemo>();

function memoFor(cache: FrameCache | undefined, world: World, art: ArtLookup | null): EntityMemo {
  if (!cache) return new EntityMemo(world, art);
  let memo = MEMOS.get(cache);
  if (!memo || memo.world !== world || memo.art !== art) {
    memo = new EntityMemo(world, art);
    MEMOS.set(cache, memo);
  }
  return memo;
}

/**
 * A field plot lies flat on its own tile. Every other building stands with
 * the front corner of its drawing on the tile centre (art.ts footAnchor), but
 * the plot (building/field) is ground, not a wall: its fenced ground diamond
 * must cover the field's floor tile, where the field soil is drawn
 * (terrain-tiles.ts), or the soil shows half a tile in front of the fence and
 * the fence encloses grass. So the plot is sunk by the height of its ground
 * diamond's centre above its foot: its manifest groundCentre (measured from
 * its pixels by scripts/building-manifest.js), else half a tile. The crop art
 * is anchored on its own diamond's centre, which then is the tile centre.
 */
const PLOT_KEY = 'building/field/active/Summer';
function plotLift(art: ArtLookup | null): number {
  const plot = art?.entry(PLOT_KEY);
  return plot?.groundCentre ? plot.anchor[1] - plot.groundCentre[1] : TILE_HEIGHT / 2;
}
function onTile(sprite: SpriteArt, art: ArtLookup | null): SpriteArt {
  return { ...sprite, anchor: [sprite.anchor[0], sprite.anchor[1] - plotLift(art)] };
}
/** The sprite as drawn: a field plot sunk onto its tile, anything else as is. */
function placed(e: PlaceEntity, sprite: SpriteArt, art: ArtLookup | null): SpriteArt {
  return e.kind === 'building' && e.buildingType === 'field' ? onTile(sprite, art) : sprite;
}

/** The prep of `e`, or null when it is not drawn (asleep, or off the map). */
function prepOf(memo: EntityMemo, cache: FrameCache | undefined, e: PlaceEntity, renderTime: number): EntityPrep | null {
  let prep = memo.preps.get(e);
  if (prep !== undefined) return prep;
  const tile = isDrawn(e) ? memo.world.getTile(e.tx, e.ty) : undefined;
  if (!tile) {
    prep = null;
  } else {
    const art = memo.art;
    const drawn = art ? entityArt(art, e, renderTime) : null;
    const sprite = drawn && placed(e, drawn, art);
    const animates = art !== null && sprite !== null && entityArtAnimates(art, e, sprite.gameId);
    const front = frontTile(e);
    prep = {
      e,
      // One stable sprite per entity: the key does not change when it moves.
      key: cache ? cache.entityKey(e.kind, e.id) : `${LAYER_ENTITY}:${e.kind}:${e.id}`,
      zIndex: entityDepth(front.fx, front.fy, e.kind),
      placeholder: placeholderFrameName(e),
      // With art, the ground is flat 2:1 autotiles: everything stands unlifted.
      elevation: art ? 0 : tile.elevation,
      still: animates ? null : sprite,
      animates,
      stageTint: e.kind === 'building' && e.stage ? buildingStageTint(e.stage, sprite?.gameId ?? null) : 0xffffff,
    };
  }
  memo.preps.set(e, prep);
  return prep;
}

/** Draw order of entity commands (drawOrder), on preps. */
function prepOrder(a: EntityPrep, b: EntityPrep): number {
  return a.zIndex - b.zIndex || a.e.tx - b.e.tx || a.e.ty - b.e.ty;
}

export interface EntityFrame {
  readonly world: World;
  readonly entities: readonly PlaceEntity[];
  /** Art lookup, or null to draw every entity as its placeholder. */
  readonly art: ArtLookup | null;
  readonly range: TileRange;
  readonly cameraX: number;
  readonly cameraY: number;
  readonly zoom: number;
  readonly screenW: number;
  readonly screenH: number;
  readonly selected: { tx: number; ty: number } | null;
  readonly renderTime: number;
  readonly cache?: FrameCache;
}

/**
 * Draw commands for the entities within one tile of `range`, in draw order
 * (drawOrder): art when available, coloured placeholders otherwise.
 */
export function entityCommands(f: EntityFrame): DrawCommand[] {
  const memo = memoFor(f.cache, f.world, f.art);
  const entityRange = {
    minTx: f.range.minTx - 1,
    maxTx: f.range.maxTx + 1,
    minTy: f.range.minTy - 1,
    maxTy: f.range.maxTy + 1,
  };
  const inView = EntityChunks.of(f.entities).within(entityRange);
  if (inView !== memo.inView) {
    const sorted: EntityPrep[] = [];
    for (const e of inView) {
      const prep = prepOf(memo, f.cache, e, f.renderTime);
      if (prep) sorted.push(prep);
    }
    // Stable, as the commands were sorted before: ties keep list order.
    sorted.sort(prepOrder);
    memo.inView = inView;
    memo.sorted = sorted;
  }

  const { art, selected, renderTime } = f;
  const out: DrawCommand[] = new Array(memo.sorted.length);
  for (let i = 0; i < memo.sorted.length; i++) {
    const p = memo.sorted[i];
    const e = p.e;
    const { x, y } = worldToScreenFoot(e.tx, e.ty, p.elevation, f.cameraX, f.cameraY, f.zoom, f.screenW, f.screenH);
    const animated = p.animates && art ? entityArt(art, e, renderTime) : null;
    const sprite = animated ? placed(e, animated, art) : p.still;
    out[i] = {
      key: p.key,
      layer: LAYER_ENTITY,
      tx: e.tx,
      ty: e.ty,
      x,
      y,
      zIndex: p.zIndex,
      texture: sprite?.gameId ?? p.placeholder,
      placeholder: p.placeholder,
      frame: sprite?.frame ?? null,
      anchor: sprite?.anchor ?? placeholderAnchor(p.placeholder),
      tint: sprite && selected && selected.tx === e.tx && selected.ty === e.ty ? 0xffaa00 : p.stageTint,
      alpha: 1,
      kind: 'entity',
      id: e.id,
      entityKind: e.kind,
    };
  }
  return out;
}
