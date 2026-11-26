/**
 * scripts/generate-art.js
 *
 * Generates the PixelLab art referenced by assets/manifest.json as indexed PNGs.
 *
 * Every manifest entry gets a file at `assets/<entry.file>` whose pixel size
 * matches its frameData contract:
 *   - frameCount <= 1: one frame of frameWidth x frameHeight (direction ignored
 *     by the renderer, which draws the whole texture).
 *   - frameCount > 1 (animation sheets): frameWidth * framesPerDir wide,
 *     frameHeight * directions tall, laid out as direction rows of frame
 *     columns, matching art.frameRect / animationFrame.
 *
 * Palette: the manifest's 36-colour earthy palette; palette index 0 is
 * transparency (tRNS). No canvas or native deps: pure pixel math + zlib.
 */
import fs from 'fs';
import path from 'path';
import { encodePNG, paletteFromHex } from './png.js';
import { Pix, clamp } from './pix.js';

const ROOT = process.cwd();
const MANIFEST_PATH = path.join(ROOT, 'assets', 'manifest.json');
const MANIFEST = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const PAL = paletteFromHex(MANIFEST.style.palette); // Uint8Array RGB, index 0 = transparent

// ---- semantic palette indices (manifest order) ----
const TR = 0;
const BARK = 1, WOOD = 2, WOODM = 3, WOODL = 4, WOODXL = 5, PLANK = 6, PLANKL = 7;
const SLATED = 17;
const STONED = 18, STONE = 19, STONEL = 22, STONE22 = 23;
const SNOW = 24, SNOWL = 25;
const GRD = 10, GR = 11, GRM = 12, GRL = 13, LEAFL = 14, LEAFXL = 15;
const WATER = 16, WATERM = 20, WATERL = 21;
const EARTH = 3, EARTHL = 4, EARTHXL = 5;
const OR = 26, DOR = 27, YEL = 29, LIME = 28;
const SKIN = 30, CREAM = 31;

const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'];

function seasonOf(key) {
  return SEASONS.indexOf(key.split('/').pop());
}

// ---- deterministic per-asset seeded random ----
function seedOf(key) {
  let s = 0;
  for (let i = 0; i < key.length; i++) s = ((s * 31) + key.charCodeAt(i)) | 0;
  return s < 0 ? -s : s;
}
let rngSeed = 1;
function srng(key) { rngSeed = seedOf(key) || 1; }
function rnd() {
  rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
  return (rngSeed >>> 8) / 255;
}
function rndInt(max) { return Math.floor(rnd() * max); }
function rndPick(arr) { return arr[Math.floor(rnd() * arr.length)]; }

// ---- cell drawer (offsets origin within a Pix) ----
function C(pix, ox, oy) {
  return {
    w: pix.w - ox, h: pix.h - oy,
    set(x, y, c) { pix.set(ox + x, oy + y, c); },
    get(x, y) { return pix.get(ox + x, oy + y); },
    rect(x, y, w, h, c) { pix.rect(ox + x, oy + y, w, h, c); },
    rectOutline(x, y, w, h, c) { pix.rectOutline(ox + x, oy + y, w, h, c); },
    circ(cx, cy, r, c) { pix.circ(ox + cx, oy + cy, r, c); },
    line(x0, y0, x1, y1, c) { pix.line(ox + x0, oy + y0, ox + x1, oy + y1, c); },
    tri(x0, y0, x1, y1, x2, y2, c) { pix.tri(ox + x0, oy + y0, ox + x1, oy + y1, ox + x2, oy + y2, c); },
  };
}

// ---- seasonal foliage colours ----
function foliage(season) {
  // 0 Spring, 1 Summer, 2 Autumn, 3 Winter
  if (season === 2) return YEL;
  if (season === 3) return STONED; // dormant grass
  return season === 1 ? GRM : GR;
}
function foliageLight(season) {
  if (season === 2) return LIME;
  if (season === 3) return SNOWL;
  return season === 1 ? GRL : GRM;
}

// ==== terrain ================================================================
function drawTerrain(cell, kind, season) {
  const { w, h } = cell;
  let base, edge, shade, speckA, speckB;
  switch (kind) {
    case 'grass':
      base = foliage(season); edge = foliageLight(season); shade = GRD;
      speckA = GRL; speckB = LEAFL;
      break;
    case 'dirt':
      base = EARTH; edge = EARTHL; shade = BARK; speckA = WOODM; speckB = STONED;
      break;
    case 'water':
      base = WATER; edge = WATERL; shade = WATERM; speckA = STONEL; speckB = STONE22;
      break;
    case 'snow':
      base = SNOW; edge = SNOWL; shade = STONEL; speckA = SNOWL; speckB = STONE22;
      break;
    case 'field':
      base = season === 2 ? DOR : LIME; edge = YEL; shade = EARTH; speckA = EARTHL; speckB = BARK;
      break;
    default:
      base = GR; edge = GRL; shade = GRD; speckA = GRL; speckB = LEAFL;
      break;
  }
  cell.rect(0, 0, w, h, base);
  cell.rect(0, 0, w, Math.max(2, Math.floor(h / 5)), edge);
  cell.rect(0, h - Math.max(2, Math.floor(h / 5)), w, Math.max(2, Math.floor(h / 5)), shade);
  srng(kind);
  for (let i = 0; i < (kind === 'grass' || kind === 'field' ? 9 : 6); i++) {
    const x = rndInt(w - 2) + 1, y = rndInt(h - 2) + 1;
    const c = season === 3 ? (rnd() < 0.5 ? SNOW : speckB) : rnd() < 0.5 ? speckA : speckB;
    if (kind === 'water') {
      cell.line(x, y, x + rndInt(6) + 2, y, c);
    } else {
      cell.set(x, y, c);
      cell.set(x + 1, y, c);
    }
  }
  if (kind === 'field') {
    for (let y = 4; y < h; y += 6) cell.line(0, y, w - 1, y, shade);
  }
  if (kind === 'snow') {
    for (let i = 0; i < 14; i++) { const x = rndInt(w), y = rndInt(Math.floor(h / 2)); cell.set(x, y, SNOW); cell.set(x, y + 1, SNOW); }
  }
  if (season === 3 && (kind === 'grass' || kind === 'dirt')) {
    for (let i = 0; i < 10; i++) cell.set(rndInt(w), rndInt(h), SNOW);
  }
}

function drawTransition(cell, kind, season) {
  const { w, h } = cell;
  const [a, b] = kind.split('-');
  const ca = terrainBase(a, season), cb = terrainBase(b, season);
  srng(kind);
  let yy = h / 2;
  for (let x = 0; x < w; x++) {
    yy += (rnd() - 0.5) * 2;
    yy = clamp(yy, 2, h - 3);
    const yTop = Math.floor(yy);
    cell.rect(x, 0, 1, yTop, ca);
    cell.rect(x, yTop, 1, h - yTop, cb);
    if (yTop > 0) cell.set(x, yTop - 1, rnd() < 0.5 ? ca : cb);
  }
}
function terrainBase(kind, season) {
  switch (kind) {
    case 'grass': return foliage(season);
    case 'dirt': return EARTH;
    case 'water': return WATER;
    case 'snow': return SNOW;
    case 'field': return season === 2 ? DOR : LIME;
    default: return GR;
  }
}

function drawRoad(cell, kind, season) {
  const { w, h } = cell;
  srng(kind);
  if (kind === 'dirt') {
    cell.rect(0, 0, w, h, EARTH);
    const track = WOODM;
    for (let y = 0; y < h; y += 4) {
      cell.line(6, y, w - 7, y, track);
      cell.line(6, y + 1, w - 7, y + 1, track);
    }
    for (let i = 0; i < 8; i++) cell.set(rndInt(w), rndInt(h), STONED);
  } else {
    cell.rect(0, 0, w, h, STONED);
    for (let i = 0; i < 40; i++) {
      const x = rndInt(w), y = rndInt(h);
      cell.circ(x, y, 1 + (rnd() < 0.5 ? 0 : 1), rndPick([STONE, STONEL, STONE22, WOODXL]));
    }
    cell.rectOutline(0, 0, w, h, STONEL);
  }
}

// ==== buildings ==============================================================
const BUILD_STYLE = {
  tent: { wall: OR, roof: DOR, door: CREAM },
  wooden_house: { wall: WOODL, roof: WOODM, door: DOR },
  stone_house: { wall: STONEL, roof: STONED, door: WOODXL },
  storehouse: { wall: WOODL, roof: WOODM, door: DOR },
  cellar: { wall: STONE, roof: STONED, door: WOODXL },
  woodcutter: { wall: WOODL, roof: WOODM, door: DOR },
  forester: { wall: WOODL, roof: GRL, door: DOR },
  quarry: { wall: STONEL, roof: STONED, door: WOODXL },
  mine: { wall: STONEL, roof: STONED, door: WOODXL },
  field: { wall: EARTH, roof: null, door: null },
  orchard: { wall: EARTH, roof: null, door: null },
  pasture: { wall: EARTH, roof: null, door: null },
  hunters_lodge: { wall: WOODL, roof: WOODM, door: DOR },
  fishers_hut: { wall: WOODL, roof: WOODM, door: CREAM },
  foragers_hut: { wall: WOODL, roof: WOODM, door: CREAM },
  mill_bakery: { wall: WOODL, roof: WOODM, door: DOR },
  smokehouse: { wall: WOODL, roof: WOODM, door: DOR },
  smithy: { wall: WOODL, roof: STONED, door: DOR },
  tailor: { wall: WOODL, roof: OR, door: CREAM },
  potter: { wall: WOODL, roof: DOR, door: CREAM },
  herbalist: { wall: WOODL, roof: GRM, door: CREAM },
  well: { wall: STONEL, roof: STONED, door: null },
  school: { wall: WOODL, roof: WOODM, door: DOR },
  chapel: { wall: STONEL, roof: STONED, door: WOODXL },
  burial_ground: { wall: STONED, roof: null, door: null },
  trading_post: { wall: WOODL, roof: OR, door: CREAM },
  town_board: { wall: WOODL, roof: DOR, door: null },
};

function drawBuilding(cell, type, stage, season) {
  const { w, h } = cell;
  const style = BUILD_STYLE[type] || BUILD_STYLE.wooden_house;
  const winter = season === 3;
  const autumn = season === 2;
  const roofH = type === 'tent' ? Math.max(4, Math.floor(h / 3)) : Math.max(4, Math.floor(h / 4));
  const roofless = ['field', 'orchard', 'pasture', 'burial_ground', 'town_board', 'well'].includes(type);

  if (stage === 'planned') {
    cell.rectOutline(0, 0, w, h, STONED);
    cell.line(4, 4, w - 5, h - 5, STONED);
    cell.line(w - 5, 4, 4, h - 5, STONED);
    return;
  }
  if (stage === 'cleared') {
    cell.rect(0, 0, w, h, EARTHL);
    cell.rectOutline(0, 0, w, h, STONED);
    srng(type + stage);
    for (let i = 0; i < 6; i++) cell.set(rndInt(w), rndInt(h), STONED);
    return;
  }
  if (stage === 'materials') {
    cell.rect(0, 0, w, h, WOOD);
    srng(type + stage);
    for (let y = 2; y < h - 2; y += 6) cell.line(2, y, w - 3, y, PLANKL);
    cell.rectOutline(0, 0, w, h, STONED);
    return;
  }
  if (stage === 'under-construction') {
    cell.rect(0, 0, w, h, WOOD);
    for (let y = 2; y < h - 2; y += 6) cell.line(2, y, w - 3, y, PLANKL);
    srng(type + stage);
    for (let x = 4; x < w - 4; x += 6) cell.line(x, 2, x, h - 3, BARK);
    cell.rectOutline(0, 0, w, h, STONED);
    cell.line(4, 4, w - 5, h - 5, STONEL);
    return;
  }
  // active and damaged share the active drawing; damaged adds cracks after.
  drawBuildingActive(cell, type, style, w, h, winter, autumn, roofless, roofH);
  if (stage === 'damaged') {
    srng(type);
    cell.line(4, roofH + 4, w - 5, h - 8, STONED);
    cell.line(w - 5, roofH + 4, 4, h - 8, STONED);
    for (let i = 0; i < 4; i++) cell.set(rndInt(w - 4) + 2, rndInt(h - 10) + roofH + 2, STONED);
  }
}

function drawBuildingActive(cell, type, style, w, h, winter, autumn, roofless, roofH) {
  const roof = style.roof;
  const wall = style.wall;
  const door = style.door;
  cell.rect(0, h - 6, w, 6, EARTHL);

  if (type === 'field') {
    cell.rect(0, 0, w, h, EARTHL);
    for (let y = 3; y < h; y += 7) cell.line(2, y, w - 3, y, EARTH);
    for (let i = 0; i < 4; i++) cell.line(3 + i * 14, 0, 3 + i * 14, h - 1, STONED);
    return;
  }
  if (type === 'orchard') {
    cell.rect(0, 0, w, h, EARTHL);
    const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
    cell.circ(cx, cy, Math.min(w, h) / 3, GRM);
    cell.rect(cx - 1, cy + Math.min(w, h) / 3, 2, 4, BARK);
    for (let i = 0; i < 4; i++) {
      const x = 6 + i * Math.floor((w - 12) / 3), y = h - 6;
      cell.rect(x, y - 3, 2, 3, BARK);
      cell.circ(x + 1, y - 5, 3, autumn ? DOR : LIME);
    }
    return;
  }
  if (type === 'pasture') {
    cell.rect(0, 0, w, h, GRM);
    cell.rectOutline(0, 0, w, h, BARK);
    for (let x = 6; x < w - 6; x += 12) { cell.rect(x, 2, 2, h - 4, BARK); cell.line(x, 0, x + 4, h, BARK); }
    return;
  }
  if (type === 'burial_ground') {
    cell.rect(0, 0, w, h, EARTHL);
    for (let i = 0; i < 5; i++) {
      const x = 8 + i * Math.floor((w - 16) / 4), y = h - 10;
      cell.rect(x, y - 6, 3, 6, STONEL);
      cell.line(x, y - 6, x + 2, y - 4, STONED);
      cell.line(x + 2, y - 6, x, y - 4, STONED);
    }
    return;
  }
  if (type === 'town_board') {
    cell.rect(Math.floor(w / 2 - 2), 4, 4, h - 8, BARK);
    cell.rect(4, Math.floor(h / 3), w - 8, Math.floor(h / 3), WOODL);
    cell.rectOutline(4, Math.floor(h / 3), w - 8, Math.floor(h / 3), OR);
    return;
  }
  if (type === 'well') {
    const cx = Math.floor(w / 2), cy = Math.floor(h / 2);
    const r = Math.min(w, h) / 3;
    cell.circ(cx, cy, r, STONEL);
    cell.circ(cx, cy, r - 2, TR);
    cell.rect(cx - 1, cy - r, 2, r, WOODL);
    cell.tri(cx - 6, cy - r, cx + 6, cy - r, cx, cy - r - 4, STONED);
    return;
  }

  // generic walled + roofed building
  cell.rect(2, roofH, w - 4, h - roofH - 6, wall);
  cell.tri(0, roofH, Math.floor(w / 2), 2, w, roofH, roof);
  cell.line(0, roofH, Math.floor(w / 2), 2, STONED);
  cell.line(Math.floor(w / 2), 2, w, roofH, STONED);
  if (w > 60) {
    cell.rect(Math.floor(w / 3), roofH + 6, 6, 4, CREAM);
    cell.rect(w - Math.floor(w / 3) - 6, roofH + 6, 6, 4, CREAM);
  }
  if (door) {
    const dx = Math.floor(w / 2 - 3), dy = h - 10;
    cell.rect(dx, Math.max(roofH + 2, dy), 6, Math.min(8, h - 6 - dy), door);
    cell.line(dx, Math.max(roofH + 2, dy), dx + 5, Math.max(roofH + 2, dy), STONED);
  }

  // special details on top of generic buildings
  if (type === 'chapel') {
    cell.line(Math.floor(w / 2), 2, Math.floor(w / 2), roofH - 2, OR);
    cell.line(Math.floor(w / 2) - 3, 2, Math.floor(w / 2) + 3, 2, OR);
  }
  if (type === 'smithy') {
    cell.rect(Math.floor(w / 2 - 4), h - 10, 8, 6, STONE);
  }
  if (type === 'mill_bakery') {
    cell.circ(w - 10, Math.floor(h / 2), 5, STONED);
    cell.line(w - 10, Math.floor(h / 2) - 5, w - 10, Math.floor(h / 2) + 5, STONEL);
    cell.line(w - 15, Math.floor(h / 2), w - 5, Math.floor(h / 2), STONEL);
  }
  if (type === 'smokehouse') {
    cell.circ(w - 6, 4, 3, CREAM);
    cell.circ(w - 6, 2, 2, TR);
  }

  // seasonal ground dressing
  srng(type);
  if (winter) {
    cell.rect(2, 2, w - 4, 4, SNOW);
    for (let i = 0; i < 8; i++) cell.set(rndInt(w - 4) + 2, h - 4 - rndInt(4), SNOW);
  } else if (autumn) {
    for (let i = 0; i < 8; i++) cell.set(rndInt(w - 4) + 2, h - 4 - rndInt(4), DOR);
  }
}

// ==== trees ==================================================================
function drawTree(cell, species, stage, season) {
  const { w, h } = cell;
  const old = stage === 'old';
  const cx = Math.floor(w / 2);
  const trunkH = Math.floor(h / 2);
  const trunkW = stage === 'sapling' ? 1 : 2;
  cell.rect(cx - Math.floor(trunkW / 2), h - trunkH, trunkW + (old ? 1 : 0), trunkH,
    species === 'birch' ? STONEL : BARK);
  if (species === 'birch') {
    for (let y = h - trunkH; y < h; y += 4) cell.line(cx - 1, y, cx + 1, y, SLATED);
  }
  const canopyR = stage === 'sapling' ? 5 : stage === 'young' ? 9 : 13;
  const canopyCy = Math.floor(h / 3);
  const leafC = foliage(season);
  const leafLight = foliageLight(season);
  const bare = season === 3;
  if (species === 'pine') {
    for (let t = 0; t < 3; t++) {
      const r = canopyR - t * 3;
      const yy = canopyCy + t * 4;
      cell.tri(cx, yy, cx - r, yy + r, cx + r, yy + r, bare ? TR : leafC);
      if (!bare && t % 2 === 0) cell.line(cx - r, yy + r, cx + r, yy + r, leafLight);
    }
    cell.rect(cx - 1, canopyCy + 12, 2, 4, BARK);
  } else if (bare) {
    cell.line(cx, canopyCy, cx - canopyR, canopyCy - 4, BARK);
    cell.line(cx, canopyCy, cx + canopyR, canopyCy - 4, BARK);
    for (let i = 0; i < 6; i++) cell.set(cx + rndInt(canopyR * 2) - canopyR, canopyCy + rndInt(6) - 3, SNOW);
  } else {
    cell.circ(cx, canopyCy, canopyR, leafC);
    cell.circ(cx - Math.floor(canopyR / 2), canopyCy - 3, Math.floor(canopyR / 2), leafLight);
    if (species === 'apple' && (season === 1 || season === 2)) {
      for (let i = 0; i < 5; i++) cell.set(cx + rndInt(canopyR) - Math.floor(canopyR / 2), canopyCy + rndInt(canopyR) - Math.floor(canopyR / 2), OR);
    }
  }
  if (season === 2) {
    for (let i = 0; i < 6; i++) cell.set(cx + rndInt(6) - 3, h - 4 - rndInt(3), DOR);
  }
}

// ==== characters =============================================================
const OUTFIT_CLOTH = {
  'character/villager_base': GRM,
  'character/villager_child': LIME,
  'character/villager_elder': STONEL,
  'character/villager_sick': STONED,
  'character/villager_outfit_tunic': OR,
  'character/villager_outfit_cloak': STONE,
  'character/villager_outfit_apron': YEL,
  'character/villager_outfit_robe': DOR,
};

function drawCharacter(cell, key, season) {
  const { w, h } = cell;
  const cx = Math.floor(w / 2);
  const cloth = OUTFIT_CLOTH[key] ?? GRM;
  const headR = Math.max(2, Math.floor(w / 10));
  const headY = headR + 2;
  const winter = season === 3;
  cell.circ(cx, headY, headR, SKIN);
  if (key.includes('elder')) {
    cell.circ(cx, headY - 1, headR, STONE22);
    cell.circ(cx, headY - 1, headR - 1, TR);
  }
  cell.set(cx - 1, headY - 1, BARK);
  cell.set(cx + 1, headY - 1, BARK);
  const bodyTop = headY + headR + 1;
  cell.rect(cx - 4, bodyTop, 8, h - bodyTop - 6, cloth);
  cell.rect(cx - 6, bodyTop + 2, 3, 6, SKIN);
  cell.rect(cx + 3, bodyTop + 2, 3, 6, SKIN);
  cell.rect(cx - 3, h - 8, 3, 6, WOODM);
  cell.rect(cx, h - 8, 3, 6, WOODM);
  if (winter) cell.rect(cx - 2, headY - 2, headR * 2, 4, SNOWL);
  if (key.includes('sick')) cell.set(cx, headY + 1, DOR);
}

// ==== animations =============================================================
// Draw a small person at (cx, foot) in sheet space, facing dir (0=S .. 7),
// walk phase 0..1, holding `tool`.
function drawAnimator(pix, cx, foot, dir, phase, tool, season, ox, oy) {
  const cell = C(pix, ox, oy);
  const side = dir === 2 || dir === 6;
  const back = dir === 4;
  const headR = 4;
  const headY = foot - 26;
  const skin = season === 3 ? CREAM : SKIN;
  const cloth = tool === 'carry' ? PLANK : GRM;
  const wx = cx - ox, wy = foot - oy, hy = headY - oy;
  if (side) {
    cell.rect(wx - 2, hy, 5, wy - hy - 6, cloth);
    cell.circ(wx + (dir === 6 ? -1 : 1), hy, headR, skin);
    const leg = phase < 0.5 ? 0 : 3;
    cell.rect(wx + leg, wy - 6, 3, 6, WOODM);
    cell.rect(wx + leg + 3, wy - 6, 3, 6, WOODM);
    cell.rect(wx + 5, hy + headR + 3, 3, 5, skin);
  } else {
    cell.rect(wx - 4, hy + headR + 1, 8, wy - hy - 7, back ? STONE22 : cloth);
    cell.circ(wx, hy, headR, skin);
    cell.set(wx - 1, hy - 1, BARK);
    cell.set(wx + 1, hy - 1, BARK);
    const bob = Math.abs(phase - 0.5) < 0.25 ? 1 : 0;
    cell.rect(wx - 3, wy - 6 - bob, 3, 6, WOODM);
    cell.rect(wx, wy - 6 - bob, 3, 6, WOODM);
    cell.rect(wx - 6, hy + headR + 3, 3, 5, skin);
    cell.rect(wx + 3, hy + headR + 3, 3, 5, skin);
  }
  const hx = wx;
  if (tool === 'carry') {
    cell.rect(hx - 2, hy + headR + 1, 4, 4, WOODL);
    cell.rect(hx - 2, hy + headR - 2, 4, 2, PLANKL);
  } else if (tool === 'chop' || tool === 'hammer' || tool === 'dig') {
    const raised = phase < 0.5;
    cell.line(hx, hy + headR + 1, hx + (raised ? -6 : 0), hy + headR + 1 - (raised ? 6 : 0), WOODM);
    cell.rect(hx + (raised ? -7 : 0), hy + headR + 1 - (raised ? 8 : 2), 2, 2, STONED);
  } else if (tool === 'harvest') {
    cell.line(hx + 3, hy + headR + 1, hx + 7, hy + headR - 2, BARK);
  } else if (tool === 'fish') {
    cell.line(hx + 4, hy + headR + 1, hx + 9, hy + headR - 4, BARK);
    cell.line(hx + 9, hy + headR - 4, hx + 9, hy + headR + 2, LIME);
  }
}

function animationTool(key) {
  const anim = key.split('/').pop();
  if (anim === 'villager_carry') return 'carry';
  if (anim === 'villager_chop') return 'chop';
  if (anim === 'villager_dig') return 'dig';
  if (anim === 'villager_hammer') return 'hammer';
  if (anim === 'villager_harvest') return 'harvest';
  if (anim === 'villager_fish') return 'fish';
  return null;
}

// ==== animals ================================================================
function drawAnimal(cell, species, season) {
  const { w, h } = cell;
  const cx = Math.floor(w / 2);
  const cy = Math.floor(h / 2);
  const foot = h - 4;
  srng(species);
  let bodyC, headC, legC;
  switch (species) {
    case 'deer': bodyC = WOODL; headC = WOODL; legC = WOODM; break;
    case 'boar': bodyC = BARK; headC = WOOD; legC = BARK; break;
    case 'rabbit': bodyC = GRM; headC = GRM; legC = WOODM; break;
    case 'wolf': bodyC = STONEL; headC = STONE; legC = STONED; break;
    default: bodyC = WOODL; headC = WOODL; legC = WOODM;
  }
  const r = species === 'rabbit' ? 4 : species === 'boar' ? 9 : 7;
  cell.circ(cx, cy, r, bodyC);
  cell.circ(cx + r + 2, cy - 2, Math.floor(r / 1.5), headC);
  for (let i = 0; i < 4; i++) {
    const lx = cx - r + 2 + i * Math.floor((r * 2 - 4) / 3);
    cell.rect(lx, foot - 4, 2, 4, legC);
  }
  cell.set(cx - r - 1, cy, species === 'deer' ? WOODXL : bodyC);
  if (species === 'rabbit') {
    cell.rect(cx + r + 3, cy - 6, 2, 5, bodyC);
    cell.rect(cx + r + 6, cy - 6, 2, 5, bodyC);
  }
  if (season === 3) {
    for (let i = 0; i < 4; i++) cell.set(cx + rndInt(6) - 3, cy + rndInt(4) - 2, SNOW);
  }
}

// ==== props ==================================================================
function drawProp(cell, kind, season) {
  const { w, h } = cell;
  const cx = Math.floor(w / 2);
  const foot = h - 2;
  srng(kind);
  if (kind === 'town_board' || kind === 'well_sign' || kind === 'trading_sign') {
    cell.rect(cx - 1, 4, 2, foot - 4, BARK);
    cell.rect(4, Math.floor(h / 3), w - 8, Math.floor(h / 4), WOODL);
    cell.rectOutline(4, Math.floor(h / 3), w - 8, Math.floor(h / 4), OR);
    if (kind === 'trading_sign') {
      cell.circ(cx, Math.floor(h / 2), 3, YEL);
      cell.circ(cx, Math.floor(h / 2), 3, TR);
      cell.line(cx - 1, Math.floor(h / 2) - 1, cx + 1, Math.floor(h / 2) + 1, OR);
    }
  } else if (kind === 'burial_marker') {
    cell.rect(cx - 3, foot - 10, 6, 10, STONEL);
    cell.line(cx - 1, foot - 10, cx + 1, foot - 2, STONED);
    cell.line(cx + 1, foot - 10, cx - 1, foot - 2, STONED);
    for (let i = 0; i < 5; i++) cell.set(cx + rndInt(4) - 2, foot - 4 + rndInt(3), GRM);
  } else if (kind === 'fire_pit') {
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      cell.circ(cx + Math.floor(Math.cos(a) * 6), Math.floor(foot / 2) + Math.floor(Math.sin(a) * 3), 2, STONED);
    }
    cell.tri(cx, Math.floor(foot / 2) - 4, cx - 4, Math.floor(foot / 2) + 2, cx + 4, Math.floor(foot / 2) + 2, OR);
    cell.tri(cx, Math.floor(foot / 2) - 6, cx - 2, Math.floor(foot / 2), cx + 2, Math.floor(foot / 2), DOR);
  } else if (kind === 'cart') {
    cell.rect(4, Math.floor(h / 3), w - 8, Math.floor(h / 3), WOODL);
    cell.rectOutline(4, Math.floor(h / 3), w - 8, Math.floor(h / 3), BARK);
    cell.circ(8, foot - 1, 4, WOODM);
    cell.circ(8, foot - 1, 4, TR);
    cell.line(8, foot - 5, 8, foot + 1, BARK);
    cell.circ(w - 8, foot - 1, 4, WOODM);
    cell.circ(w - 8, foot - 1, 4, TR);
    cell.line(w - 8, foot - 5, w - 8, foot + 1, BARK);
    cell.rect(8, Math.floor(h / 3) - 3, w - 16, 3, BARK);
  }
}

// ==== main ===================================================================
function sheetDims(fd) {
  const dirs = Math.max(1, fd.directions || 1);
  const count = Math.max(1, fd.frameCount || 1);
  if (count <= 1) return { w: fd.frameWidth, h: fd.frameHeight, framesPerDir: 1, dirs: 1 };
  const framesPerDir = Math.max(1, Math.floor(count / dirs));
  return { w: fd.frameWidth * framesPerDir, h: fd.frameHeight * dirs, framesPerDir, dirs };
}

function drawCategory(pix, key, entry, season) {
  console.log(`CAT ${key}`);
  const fd = entry.frameData;
  const prefix = key.split('/')[0];
  const parts = key.split('/');
  const stage = parts[2];
  const kind = parts[1];
  const fw = fd.frameWidth, fh = fd.frameHeight;
  const dirs = Math.max(1, fd.directions || 1);
  const count = Math.max(1, fd.frameCount || 1);
  const framesPerDir = count <= 1 ? 1 : Math.max(1, Math.floor(count / dirs));

  if (count <= 1) {
    const cell = C(pix, 0, 0);
    switch (prefix) {
      case 'terrain':
        if (parts[2] && parts[2].includes('-')) drawTransition(cell, parts[2], season);
        else if (kind === 'road') drawRoad(cell, parts[2], season);
        else drawTerrain(cell, kind, season);
        break;
      case 'building': drawBuilding(cell, kind, stage, season); break;
      case 'tree': drawTree(cell, kind, stage, season); break;
      case 'character': drawCharacter(cell, key, season); break;
      case 'animal': drawAnimal(cell, kind, season); break;
      case 'prop': drawProp(cell, kind, season); break;
      default: cell.rect(0, 0, fw, fh, GRM);
    }
    return;
  }

  // animation sheet: direction rows of frame columns
  const tool = animationTool(key);
  for (let d = 0; d < dirs; d++) {
    for (let f = 0; f < framesPerDir; f++) {
      const ox = f * fw, oy = d * fh;
      const phase = framesPerDir > 1 ? f / (framesPerDir - 1) : 0;
      drawAnimator(pix, ox + Math.floor(fw / 2), oy + fh - 2, d, phase, tool, season, ox, oy);
    }
  }
}

function main() {
  const assets = MANIFEST.assets;
  const outDir = ROOT; // entry.file already starts with "assets/"
  let generated = 0, bytes = 0, t0 = Date.now();
  for (const [key, entry] of Object.entries(assets)) {
    console.log(`START ${key}`);
    const file = path.join(outDir, entry.file);
    const fd = entry.frameData;
    const dims = sheetDims(fd);
    const season = seasonOf(key);
    const tFile = Date.now();
    const pix = new Pix(dims.w, dims.h);
    drawCategory(pix, key, entry, season);
    const tDraw = Date.now();
    const buf = encodePNG(pix.p, dims.w, dims.h, PAL, 0);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
    generated++;
    bytes += buf.length;
    if (generated % 25 === 0 || (Date.now() - tFile) > 200) {
      console.log(`  [${generated}] ${key} ${dims.w}x${dims.h} draw=${tDraw-tFile}ms enc=${Date.now()-tDraw}ms total=${Date.now()-t0}ms`);
    }
    if (generated % 100 === 0) console.log(`  ...${generated} generated`);
  }
  console.log(`generated ${generated} art files (${(bytes / 1024).toFixed(0)} KB) into assets/ in ${((Date.now()-t0)/1000).toFixed(1)}s`);
}

main();
