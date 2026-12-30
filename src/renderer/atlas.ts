/**
 * Placeholder texture atlas for the isometric renderer.
 *
 * Until PixelLab art lands every entity the sim has is drawn from coloured
 * isometric placeholders, and they must read at a glance: villagers are small
 * upright figures (children smaller), each building type is a box the size of
 * its footprint with its own roof colour (tents are tents), construction shows
 * as an outline when planned and a half-height shell while building, trees
 * grow taller with age and change colour with the season, and each animal
 * species has its own shape and colour.
 *
 * `placeholderSpecs()` describes every frame (size, foot pivot, colour, draw
 * routine) without touching the DOM, so tests can check coverage and layout;
 * `buildPlaceholderAtlas()` packs and draws them onto one canvas so all
 * placeholder sprites batch on a single texture.
 */

import * as PIXI from 'pixi.js';
import simData from '../../data/tuning.js';
import { ANIMAL_SPECIES } from '../sim/animals.js';
import { HALF_TH, HALF_TW, TILE_HEIGHT, TILE_WIDTH } from './iso.js';
import { shade, speckles } from './tile-shade.js';
import type { PlaceEntity } from './frame.js';

const ATLAS_WIDTH = 1024;
const PAD = 2;

type Frame = { x: number; y: number; w: number; h: number };
type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];

export type PlaceholderShape = 'tile' | 'cliff' | 'marker' | 'box' | 'tent' | 'tree' | 'figure' | 'animal' | 'crop';

export interface PlaceholderSpec {
  name: string;
  w: number;
  h: number;
  /** Pixel in the frame that stands on the centre of the entity's (origin) tile. */
  foot: Pt;
  /** Dominant colour: roof, canopy, tunic or coat. */
  colour: string;
  shape: PlaceholderShape;
  style: 'solid' | 'outline';
  /** Box wall height in pixels (buildings only). */
  wallHeight?: number;
  /** Draw the frame with its top-left at (ox, oy). */
  draw(ctx: Ctx, ox: number, oy: number): void;
}

export interface PlaceholderAtlas {
  texture: PIXI.Texture;
  frames: Record<string, Frame>;
}

// ---------------------------------------------------------------------------
// Subtype tables
// ---------------------------------------------------------------------------

/** Season names, in calendar order (matches frame.ts SEASONS). */
const SEASON_NAMES = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
/** Ecology tree stages, youngest first (matches sim-feed TREE_STAGE_NAMES). */
const TREE_STAGES = ['seedling', 'sapling', 'young', 'mature', 'old', 'ancient'] as const;
const TREE_HEIGHT = [8, 16, 26, 36, 44, 52];
const TREE_WIDTH = [6, 10, 16, 22, 26, 30];
const CANOPY: Record<string, string> = {
  Spring: '#86c95c',
  Summer: '#3e7d36',
  Autumn: '#d0822e',
  Winter: '#dfe7ee',
};

/** Roof colour per building type: each type reads differently at a glance. */
const ROOF: Record<string, string> = {
  tent: '#e8dcb5',
  woodenHouse: '#a0522d',
  stoneHouse: '#5d6670',
  stockpileYard: '#c8a26a',
  storehouse: '#8b5a2b',
  cellar: '#6b7d5a',
  woodcutter: '#7a4a24',
  charcoalKiln: '#3a3330',
  forester: '#4f7f3f',
  quarry: '#a9a39a',
  mine: '#4a4038',
  field: '#b89a52',
  orchard: '#6fa04a',
  pasture: '#9cc068',
  hunterLodge: '#6e5a3a',
  fisherHut: '#5b86a0',
  foragerHut: '#8a9a4a',
  smokehouse: '#4d4440',
  mill: '#d8c08a',
  bakery: '#c4683a',
  bloomery: '#8a3a2a',
  smithy: '#2f2f38',
  tanner: '#9a6a4a',
  tailor: '#8a5aa0',
  potter: '#b8734a',
  herbalist: '#5aa07a',
  dairy: '#e0e0d0',
  well: '#4a7aa8',
  tradingPost: '#c0a030',
  malthouse: '#c9a24e',
  brewhouse: '#7a3f1e',
  tavern: '#b5782a',
};
const WALL: Record<string, string> = {
  housing: '#cdb894',
  storage: '#a88a62',
  wood: '#8f6e4a',
  food: '#b59a6a',
  craft: '#b0a090',
  care: '#c8c0a8',
  trade: '#bfa77a',
};
/** Ground-level sites: a few pixels of edge, no walls. */
const FLAT = new Set(['field', 'orchard', 'pasture', 'stockpileYard', 'quarry']);
const WALL_HEIGHT: Record<string, number> = { housing: 22, well: 10, mill: 30, tradingPost: 24 };
const DEFAULT_WALL_HEIGHT = 18;
const FLAT_WALL_HEIGHT = 3;

/** Wild species then livestock: [body colour, w, h, body height, leg colour]. */
const ANIMAL_LOOK: Record<string, { colour: string; w: number; h: number; body: number; legs: string }> = {
  rabbit: { colour: '#b7a58a', w: 8, h: 7, body: 4, legs: '#8c7c64' },
  deer: { colour: '#a8743f', w: 16, h: 18, body: 6, legs: '#6e4a26' },
  boar: { colour: '#4f3a2c', w: 16, h: 10, body: 6, legs: '#2e221a' },
  wolf: { colour: '#7d838a', w: 16, h: 12, body: 5, legs: '#555a60' },
  sheep: { colour: '#eeeadf', w: 14, h: 11, body: 6, legs: '#3a3633' },
  cattle: { colour: '#3a2e2a', w: 20, h: 15, body: 8, legs: '#241c19' },
  chicken: { colour: '#f4f1e8', w: 7, h: 8, body: 4, legs: '#d8a030' },
  pig: { colour: '#e7a3a8', w: 14, h: 10, body: 6, legs: '#c07c82' },
};

type BuildingDef = { id: string; category: string; footprint: ReadonlyArray<{ dx: number; dy: number }> };
const BUILDINGS: ReadonlyArray<BuildingDef> = simData.buildings;
const BUILDING_BY_ID = new Map(BUILDINGS.map((b) => [b.id, b] as const));
const LIVESTOCK: ReadonlyArray<string> = simData.livestock.species.map((s) => s.id);

/** Construction state (SimFeed stage key) -> placeholder variant. */
function buildingVariant(stage: string | undefined): 'planned' | 'construction' | 'built' {
  switch (stage) {
    case 'planned':
    case 'cleared':
      return 'planned';
    case 'materials':
    case 'under-construction':
    case 'ruin':
      return 'construction';
    default:
      return 'built';
  }
}

/** Footprint bounding box of a building type in tiles (1x1 when unknown). */
export function buildingFootprint(typeId: string | undefined): { w: number; h: number } {
  const def = typeId ? BUILDING_BY_ID.get(typeId) : undefined;
  if (!def || def.footprint.length === 0) return { w: 1, h: 1 };
  let w = 1;
  let h = 1;
  for (const f of def.footprint) {
    w = Math.max(w, f.dx + 1);
    h = Math.max(h, f.dy + 1);
  }
  return { w, h };
}

/** The atlas frame that draws `e` (a generic marker for an unknown subtype). */
export function placeholderFrameName(e: PlaceEntity): string {
  switch (e.kind) {
    case 'villager':
      return e.child ? 'villager/child' : 'villager/adult';
    case 'trader':
      return 'villager/adult';
    case 'animal':
      return e.species && e.species in ANIMAL_LOOK ? `animal/${e.species}` : 'entity/animal';
    case 'tree': {
      if (!e.stage || !(TREE_STAGES as readonly string[]).includes(e.stage)) return 'entity/tree';
      const season = (SEASON_NAMES as readonly string[]).includes(e.season) ? e.season : 'Summer';
      return `tree/${e.stage}/${season}`;
    }
    case 'building': {
      const type = e.buildingType && BUILDING_BY_ID.has(e.buildingType) ? e.buildingType : 'unknown';
      return `building/${type}/${buildingVariant(e.stage)}`;
    }
    case 'field': {
      if (e.stage === 'fallow') return 'field/fallow';
      const crop = e.crop && CROPS.includes(e.crop) ? e.crop : 'grain';
      const stage = CROP_STAGE_LOOK.some((l) => l.stage === e.stage) ? e.stage : 'sown';
      return `field/${crop}/${stage}`;
    }
  }
  return 'entity/building';
}

// ---------------------------------------------------------------------------
// Drawing primitives
// ---------------------------------------------------------------------------

function poly(ctx: Ctx, pts: Pt[], fill: string | null, stroke: string | null = null): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

function rect(ctx: Ctx, x: number, y: number, w: number, h: number, colour: string): void {
  ctx.fillStyle = colour;
  ctx.fillRect(x, y, w, h);
}

const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const up = (p: Pt, h: number): Pt => [p[0], p[1] - h];

/** Ground diamond of a wt x ht footprint whose frame is `wallH` tall above it. */
function footprintDiamond(ox: number, oy: number, wt: number, ht: number, wallH: number): Pt[] {
  const top: Pt = [ox + ht * HALF_TW, oy + wallH];
  const right: Pt = [ox + (wt + ht) * HALF_TW, oy + wallH + wt * HALF_TH];
  const bottom: Pt = [ox + wt * HALF_TW, oy + wallH + (wt + ht) * HALF_TH];
  const left: Pt = [ox, oy + wallH + ht * HALF_TH];
  return [top, right, bottom, left];
}

// ---------------------------------------------------------------------------
// Specs
// ---------------------------------------------------------------------------

function floorSpec(name: string, colour: string, seed: number, dots: number): PlaceholderSpec {
  return {
    name,
    w: TILE_WIDTH,
    h: TILE_HEIGHT,
    foot: [HALF_TW, HALF_TH],
    colour,
    shape: 'tile',
    style: 'solid',
    draw(ctx, ox, oy) {
      const cx = ox + HALF_TW;
      const cy = oy + HALF_TH;
      poly(
        ctx,
        [
          [cx, oy],
          [ox + TILE_WIDTH, cy],
          [cx, oy + TILE_HEIGHT],
          [ox, cy],
        ],
        colour,
      );
      ctx.lineWidth = 1;
      ctx.strokeStyle = shade(colour, 0.22);
      ctx.beginPath();
      ctx.moveTo(cx - HALF_TW + 1, cy);
      ctx.lineTo(cx, cy - HALF_TH + 0.5);
      ctx.lineTo(cx + HALF_TW - 1, cy);
      ctx.stroke();
      ctx.strokeStyle = shade(colour, -0.28);
      ctx.beginPath();
      ctx.moveTo(cx - HALF_TW + 1, cy);
      ctx.lineTo(cx, cy + HALF_TH - 0.5);
      ctx.lineTo(cx + HALF_TW - 1, cy);
      ctx.stroke();
      speckles(seed, dots).forEach(({ dx, dy }, i) => {
        ctx.fillStyle = shade(colour, i % 2 === 0 ? 0.15 : -0.18);
        ctx.fillRect(cx + dx, cy + dy, i % 3 === 0 ? 2 : 1, 1);
      });
    },
  };
}

function terrainSpecs(): PlaceholderSpec[] {
  return [
    floorSpec('floor/grass', '#6fa84f', 1, 36),
    floorSpec('floor/dirt', '#8b6b4a', 2, 28),
    floorSpec('floor/water', '#4a8fa8', 3, 14),
    floorSpec('floor/stone', '#7f7f7f', 4, 22),
    {
      name: 'cliff/side',
      w: 10,
      h: 16,
      foot: [0, 0],
      colour: '#4d4d4d',
      shape: 'cliff',
      style: 'solid',
      draw: (ctx, ox, oy) => rect(ctx, ox, oy, 10, 16, '#4d4d4d'),
    },
    {
      name: 'slope/ramp',
      w: TILE_WIDTH,
      h: TILE_HEIGHT,
      foot: [HALF_TW, HALF_TH],
      colour: '#7a8a5a',
      shape: 'tile',
      style: 'solid',
      draw: (ctx, ox, oy) =>
        poly(
          ctx,
          [
            [ox + HALF_TW, oy],
            [ox + TILE_WIDTH, oy + HALF_TH],
            [ox + HALF_TW, oy + TILE_HEIGHT],
            [ox, oy + HALF_TH],
          ],
          '#7a8a5a',
        ),
    },
  ];
}

/** Generic markers for entities whose subtype has no placeholder yet. */
function markerSpec(name: string, colour: string, size: number): PlaceholderSpec {
  return {
    name,
    w: size,
    h: size,
    foot: [size / 2, size / 2],
    colour,
    shape: 'marker',
    style: 'solid',
    draw: (ctx, ox, oy) =>
      poly(
        ctx,
        [
          [ox + size / 2, oy],
          [ox + size, oy + size / 2],
          [ox + size / 2, oy + size],
          [ox, oy + size / 2],
        ],
        colour,
        shade(colour, -0.4),
      ),
  };
}

function roofColour(id: string, index: number): string {
  if (ROOF[id]) return ROOF[id];
  // A type added to data/tuning.ts after this table: spread hues so it still differs.
  const hue = (index * 137.508) % 360;
  return hslHex(hue, 0.45, 0.45);
}

function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(c * 255);
  };
  return '#' + ((1 << 24) | (f(0) << 16) | (f(8) << 8) | f(4)).toString(16).slice(1);
}

/** An isometric box over a wt x ht footprint, in one of the construction variants. */
function boxSpec(
  name: string,
  wt: number,
  ht: number,
  fullWall: number,
  roof: string,
  wall: string,
  flat: boolean,
  variant: 'planned' | 'construction' | 'built',
): PlaceholderSpec {
  const wallH =
    variant === 'planned' ? 0 : variant === 'construction' ? Math.max(1, Math.round(fullWall / 2)) : fullWall;
  const w = (wt + ht) * HALF_TW;
  const h = (wt + ht) * HALF_TH + wallH + (variant === 'planned' ? 1 : 0);
  return {
    name,
    w,
    h,
    foot: [ht * HALF_TW, wallH + HALF_TH],
    colour: roof,
    shape: 'box',
    style: variant === 'planned' ? 'outline' : 'solid',
    wallHeight: wallH,
    draw(ctx, ox, oy) {
      const [t, r, b, l] = footprintDiamond(ox, oy, wt, ht, wallH);
      if (variant === 'planned') {
        // Pegged-out site: the footprint outline in the type's roof colour.
        const inset: Pt[] = [
          [t[0], t[1] + 0.5],
          [r[0] - 0.5, r[1]],
          [b[0], b[1] - 0.5],
          [l[0] + 0.5, l[1]],
        ];
        poly(ctx, inset, null, roof);
        for (const p of inset) rect(ctx, Math.round(p[0]) - 1, Math.round(p[1]) - 1, 2, 2, shade(roof, -0.35));
        return;
      }
      const [tt, rr, bb, ll] = [up(t, wallH), up(r, wallH), up(b, wallH), up(l, wallH)];
      const wallColour = flat ? shade(roof, -0.35) : wall;
      poly(ctx, [ll, bb, b, l], shade(wallColour, -0.05)); // left (+y) face
      poly(ctx, [bb, rr, r, b], shade(wallColour, -0.3)); // right (+x) face
      if (variant === 'construction') {
        // Open shell: timber-coloured floor, roof-coloured scaffold rails.
        poly(ctx, [tt, rr, bb, ll], shade(wall, -0.45));
        ctx.lineWidth = 1;
        ctx.strokeStyle = roof;
        ctx.beginPath();
        ctx.moveTo(ll[0], ll[1]);
        ctx.lineTo(tt[0], tt[1]);
        ctx.lineTo(rr[0], rr[1]);
        ctx.stroke();
        for (const p of [ll, bb, rr]) rect(ctx, Math.round(p[0]) - 1, Math.round(p[1]), 2, wallH, shade(roof, -0.2));
        return;
      }
      if (flat) {
        poly(ctx, [tt, rr, bb, ll], roof);
        // Furrows / rows so a field reads as worked ground.
        ctx.strokeStyle = shade(roof, -0.22);
        ctx.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          const a: Pt = [ll[0] + ((tt[0] - ll[0]) * i) / 4, ll[1] + ((tt[1] - ll[1]) * i) / 4];
          const c: Pt = [bb[0] + ((rr[0] - bb[0]) * i) / 4, bb[1] + ((rr[1] - bb[1]) * i) / 4];
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(c[0], c[1]);
          ctx.stroke();
        }
        return;
      }
      // Pitched roof: the lit half and the shaded half meet on the ridge.
      const ridgeA = mid(ll, tt);
      const ridgeB = mid(bb, rr);
      poly(ctx, [tt, rr, ridgeB, ridgeA], shade(roof, 0.18));
      poly(ctx, [ridgeA, ridgeB, bb, ll], roof);
      poly(ctx, [tt, rr, bb, ll], null, shade(roof, -0.4));
      // A door on the front-left face.
      const door = mid(l, b);
      rect(
        ctx,
        Math.round(door[0]) - 2,
        Math.round(door[1]) - Math.min(9, wallH - 2),
        4,
        Math.min(9, wallH - 2),
        '#3a2a1c',
      );
    },
  };
}

/** A canvas tent on a single tile: a pyramid, two lit faces. */
function tentSpec(name: string, colour: string, variant: 'planned' | 'construction' | 'built'): PlaceholderSpec {
  if (variant === 'planned') return boxSpec(name, 1, 1, 0, colour, colour, true, 'planned');
  const peak = variant === 'built' ? 24 : 12;
  return {
    name,
    w: TILE_WIDTH,
    h: TILE_HEIGHT + peak,
    foot: [HALF_TW, peak + HALF_TH],
    colour,
    shape: 'tent',
    style: 'solid',
    draw(ctx, ox, oy) {
      const [, r, b, l] = footprintDiamond(ox, oy, 1, 1, peak);
      const apex: Pt = [ox + HALF_TW, oy];
      const inset = (p: Pt): Pt => [p[0] + (apex[0] - p[0]) * 0.1, p[1]];
      poly(ctx, [inset(l), b, apex], colour, shade(colour, -0.45));
      poly(ctx, [b, inset(r), apex], shade(colour, -0.25), shade(colour, -0.45));
      // Door flap.
      poly(
        ctx,
        [
          [b[0] - 4, b[1] - 1],
          [b[0], b[1] - 12],
          [b[0] + 1, b[1]],
        ],
        '#4a3a28',
      );
    },
  };
}

function buildingSpecs(): PlaceholderSpec[] {
  const out: PlaceholderSpec[] = [];
  const defs: BuildingDef[] = [...BUILDINGS, { id: 'unknown', category: '', footprint: [{ dx: 0, dy: 0 }] }];
  defs.forEach((def, index) => {
    const { w, h } = buildingFootprint(def.id);
    const roof = def.id === 'unknown' ? '#999999' : roofColour(def.id, index);
    const flat = FLAT.has(def.id);
    const full = flat ? FLAT_WALL_HEIGHT : (WALL_HEIGHT[def.id] ?? WALL_HEIGHT[def.category] ?? DEFAULT_WALL_HEIGHT);
    const wall = WALL[def.category] ?? '#b0a090';
    for (const variant of ['planned', 'construction', 'built'] as const) {
      const name = `building/${def.id}/${variant}`;
      out.push(
        def.id === 'tent' ? tentSpec(name, roof, variant) : boxSpec(name, w, h, full, roof, wall, flat, variant),
      );
    }
  });
  return out;
}

function treeSpec(stageIndex: number, season: string): PlaceholderSpec {
  const h = TREE_HEIGHT[stageIndex];
  const w = TREE_WIDTH[stageIndex] + 2;
  const colour = CANOPY[season];
  const trunkH = Math.max(2, Math.round(h * 0.3));
  const trunkW = stageIndex < 2 ? 1 : stageIndex < 4 ? 2 : 4;
  return {
    name: `tree/${TREE_STAGES[stageIndex]}/${season}`,
    w,
    h,
    foot: [w / 2, h - 2],
    colour,
    shape: 'tree',
    style: 'solid',
    draw(ctx, ox, oy) {
      const cx = ox + w / 2;
      const trunk = '#5a3d24';
      rect(ctx, Math.round(cx - trunkW / 2), oy + h - trunkH, trunkW, trunkH, trunk);
      const top = oy;
      const bottom = oy + h - trunkH + 1;
      const half = (w - 2) / 2;
      const canopy: Pt[] = [
        [cx, top],
        [cx + half * 0.7, top + (bottom - top) * 0.25],
        [cx + half, top + (bottom - top) * 0.7],
        [cx + half * 0.5, bottom],
        [cx - half * 0.5, bottom],
        [cx - half, top + (bottom - top) * 0.7],
        [cx - half * 0.7, top + (bottom - top) * 0.25],
      ];
      if (season === 'Winter') {
        // Bare crown: dark branches with snow on top.
        poly(ctx, canopy, '#6b5a4a', shade('#6b5a4a', -0.3));
        poly(ctx, canopy.slice(0, 3).concat([[cx - half * 0.7, top + (bottom - top) * 0.25]]), colour);
        return;
      }
      poly(ctx, canopy, colour, shade(colour, -0.35));
      // Light from the top-left.
      poly(ctx, [canopy[0], [cx, top + (bottom - top) * 0.55], canopy[5], canopy[6]], shade(colour, 0.2));
    },
  };
}

function treeSpecs(): PlaceholderSpec[] {
  const out: PlaceholderSpec[] = [];
  for (let s = 0; s < TREE_STAGES.length; s++) for (const season of SEASON_NAMES) out.push(treeSpec(s, season));
  return out;
}

/** Crop stalk height in pixels and colour per growth stage (render-state
 *  CROP_STAGES); ripe colour per crop. */
const CROP_STAGE_LOOK: ReadonlyArray<{ stage: string; stalk: number; colour: string }> = [
  { stage: 'sown', stalk: 0, colour: '#9a8a5a' },
  { stage: 'sprouting', stalk: 2, colour: '#8fc25a' },
  { stage: 'growing', stalk: 5, colour: '#5e9a3a' },
  { stage: 'ripe', stalk: 8, colour: '' },
];
const RIPE_COLOUR: Readonly<Record<string, string>> = { grain: '#d9b94a', vegetables: '#3f7a2e' };
const CROPS: ReadonlyArray<string> = Object.keys(simData.agriculture.growingDegreeDaysToMature);
const CROP_FRAME_HEADROOM = 10;
const SOIL = '#6b4a2e';

/** A field tile: a tilled soil diamond with furrows of stalks `stalk` px
 *  tall (none when fallow or just sown). */
function cropSpec(name: string, stalk: number, colour: string, soil: string): PlaceholderSpec {
  const w = TILE_WIDTH;
  const h = TILE_HEIGHT + CROP_FRAME_HEADROOM;
  return {
    name,
    w,
    h,
    foot: [HALF_TW, h - HALF_TH],
    colour,
    shape: 'crop',
    style: 'solid',
    draw(ctx, ox, oy) {
      const cy = oy + CROP_FRAME_HEADROOM + HALF_TH;
      const cx = ox + HALF_TW;
      poly(
        ctx,
        [
          [cx, cy - HALF_TH],
          [ox + w, cy],
          [cx, cy + HALF_TH],
          [ox, cy],
        ],
        soil,
        shade(soil, -0.3),
      );
      // Furrows run along the tile's x axis (screen down-right).
      for (let row = -2; row <= 2; row++) {
        for (let k = -3; k <= 3; k++) {
          const px = Math.round(cx + k * 4 - row * 4);
          const py = Math.round(cy + k * 2 + row * 2);
          // Stay inside the diamond.
          if (Math.abs(px - cx) / HALF_TW + Math.abs(py - cy) / HALF_TH > 0.8) continue;
          if (stalk === 0) {
            rect(ctx, px, py, 1, 1, colour);
          } else {
            rect(ctx, px, py - stalk, 1, stalk, colour);
            rect(ctx, px, py - stalk, 1, 1, shade(colour, 0.25));
          }
        }
      }
    },
  };
}

/** Placeholder frame names for fields live under `field/`, never under the
 *  manifest's `crop/` keys: frame-render takes a texture named like its
 *  placeholder to mean "no art", so a shared name would hide the crop art. */
function cropSpecs(): PlaceholderSpec[] {
  const out = [cropSpec('field/fallow', 0, '#7a8a4a', shade(SOIL, 0.12))];
  for (const crop of CROPS) {
    for (const look of CROP_STAGE_LOOK) {
      const colour = look.colour || RIPE_COLOUR[crop] || '#d9b94a';
      out.push(cropSpec(`field/${crop}/${look.stage}`, look.stalk, colour, SOIL));
    }
  }
  return out;
}

function figureSpec(name: string, w: number, h: number, tunic: string): PlaceholderSpec {
  return {
    name,
    w,
    h,
    foot: [w / 2, h - 1],
    colour: tunic,
    shape: 'figure',
    style: 'solid',
    draw(ctx, ox, oy) {
      const head = Math.max(3, Math.round(w * 0.5));
      const legs = Math.round(h * 0.3);
      const body = h - head - legs;
      const hx = ox + Math.round((w - head) / 2);
      // Shadow, legs, tunic, arms, head, hair.
      rect(ctx, ox, oy + h - 1, w, 1, 'rgba(0,0,0,0.35)');
      rect(ctx, ox + 1, oy + h - legs - 1, Math.floor(w / 2) - 1, legs, '#3b2f28');
      rect(ctx, ox + Math.ceil(w / 2), oy + h - legs - 1, Math.floor(w / 2) - 1, legs, '#3b2f28');
      rect(ctx, ox, oy + head, w, body, tunic);
      rect(ctx, ox, oy + head, 1, body, shade(tunic, -0.3));
      rect(ctx, ox + w - 1, oy + head, 1, body, shade(tunic, -0.3));
      rect(ctx, hx, oy, head, head, '#e2b48a');
      rect(ctx, hx, oy, head, 1, '#5a3a22');
    },
  };
}

function animalSpec(species: string): PlaceholderSpec {
  const look = ANIMAL_LOOK[species];
  const { w, h, body, colour, legs } = look;
  return {
    name: `animal/${species}`,
    w,
    h,
    foot: [w / 2, h - 1],
    colour,
    shape: 'animal',
    style: 'solid',
    draw(ctx, ox, oy) {
      const legH = Math.max(1, h - body - Math.max(2, Math.round(h * 0.25)));
      const bodyY = oy + h - legH - body;
      const head = Math.max(2, Math.round(body * 0.8));
      rect(ctx, ox, oy + h - 1, w, 1, 'rgba(0,0,0,0.3)');
      // Legs at both ends of the body.
      rect(ctx, ox + 1, bodyY + body, 1, legH, legs);
      rect(ctx, ox + w - head - 3, bodyY + body, 1, legH, legs);
      if (w > 10) {
        rect(ctx, ox + 3, bodyY + body, 1, legH, legs);
        rect(ctx, ox + w - head - 5, bodyY + body, 1, legH, legs);
      }
      rect(ctx, ox, bodyY, w - head + 1, body, colour);
      rect(ctx, ox, bodyY + body - 1, w - head + 1, 1, shade(colour, -0.3));
      // Head raised at the front.
      const headY = Math.max(oy, bodyY - Math.round(head / 2));
      rect(ctx, ox + w - head, headY, head, head, shade(colour, species === 'sheep' ? -0.55 : -0.1));
      rect(ctx, ox + w - 2, headY + 1, 1, 1, '#111111');
      if (species === 'deer') {
        rect(ctx, ox + w - head, oy, 1, Math.max(1, headY - oy), '#d8c8a0');
        rect(ctx, ox + w - 2, oy, 1, Math.max(1, headY - oy), '#d8c8a0');
      }
      if (species === 'cattle') rect(ctx, ox + 3, bodyY + 1, 4, 3, '#efe8dc');
      if (species === 'chicken') rect(ctx, ox + w - head, headY - 1, 2, 1, '#c8302a');
      if (species === 'rabbit') rect(ctx, ox + w - head, oy, 1, Math.max(1, headY - oy), colour);
      if (species === 'wolf') rect(ctx, ox, bodyY - 1, 3, 2, shade(colour, 0.2));
    },
  };
}

/** Every placeholder frame the renderer can draw. Pure: no DOM access. */
export function placeholderSpecs(): PlaceholderSpec[] {
  return [
    ...terrainSpecs(),
    markerSpec('entity/tree', '#5a9a4a', 24),
    markerSpec('entity/animal', '#8a6d4a', 20),
    markerSpec('entity/villager', '#4a8fa8', 18),
    markerSpec('entity/building', '#8b6b4a', 28),
    markerSpec('entity/water', '#4a8fa8', 20),
    ...buildingSpecs(),
    ...treeSpecs(),
    ...cropSpecs(),
    figureSpec('villager/adult', 8, 20, '#3b6fb6'),
    figureSpec('villager/child', 6, 13, '#d9a43a'),
    ...[...ANIMAL_SPECIES, ...LIVESTOCK].filter((s) => s in ANIMAL_LOOK).map(animalSpec),
  ];
}

/** Shelf-pack the frames, tallest first, into a fixed-width atlas. */
export function layoutAtlas(specs: ReadonlyArray<PlaceholderSpec>): {
  width: number;
  height: number;
  frames: Record<string, Frame>;
} {
  const frames: Record<string, Frame> = {};
  const order = [...specs].sort((a, b) => b.h - a.h || a.name.localeCompare(b.name));
  let x = PAD;
  let y = PAD;
  let shelf = 0;
  for (const s of order) {
    const w = Math.ceil(s.w);
    const h = Math.ceil(s.h);
    if (x + w + PAD > ATLAS_WIDTH) {
      x = PAD;
      y += shelf + PAD;
      shelf = 0;
    }
    frames[s.name] = { x, y, w, h };
    x += w + PAD;
    shelf = Math.max(shelf, h);
  }
  return { width: ATLAS_WIDTH, height: y + shelf + PAD, frames };
}

/** Draw every spec into `ctx` at its packed position. */
export function drawPlaceholderAtlas(
  ctx: Ctx,
  specs: ReadonlyArray<PlaceholderSpec> = placeholderSpecs(),
  layout = layoutAtlas(specs),
): { width: number; height: number; frames: Record<string, Frame> } {
  ctx.imageSmoothingEnabled = false;
  for (const s of specs) {
    const f = layout.frames[s.name];
    s.draw(ctx, f.x, f.y);
  }
  return layout;
}

export function buildPlaceholderAtlas(): PlaceholderAtlas {
  const specs = placeholderSpecs();
  const layout = layoutAtlas(specs);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const ctx = canvas.getContext('2d')!;
  const { frames } = drawPlaceholderAtlas(ctx, specs, layout);
  const texture = PIXI.Texture.from(canvas);
  texture.source.scaleMode = 'nearest';
  return { texture, frames };
}
