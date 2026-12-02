/**
 * Placeholder texture atlas for the isometric renderer.
 *
 * Draws coloured placeholder graphics (tiles, cliffs, slopes, entity markers) onto
 * a single offscreen canvas and slices it into PixiJS textures sharing one base
 * texture, so all placeholder sprites batch together. Until PixelLab art exists,
 * the world is rendered entirely from this atlas.
 */

import * as PIXI from 'pixi.js';
import { HALF_TH, HALF_TW, TILE_HEIGHT, TILE_WIDTH } from './iso.js';
import { shade, speckles } from './tile-shade.js';

const ATLAS_SIZE = 512;
const PAD = 2;

type Frame = { x: number; y: number; w: number; h: number };

export interface PlaceholderAtlas {
  texture: PIXI.Texture;
  frames: Record<string, Frame>;
}

/** Draw a filled isometric diamond into a 2D context, return its bounding rect. */
function drawDiamond(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  colour: string,
): { x: number; y: number; w: number; h: number } {
  const hw = TILE_WIDTH / 2;
  const hh = TILE_HEIGHT / 2;
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(cx, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
  ctx.fill();
  return { x: cx - hw, y: cy - hh, w: TILE_WIDTH, h: TILE_HEIGHT };
}

/** Draw a filled axis-aligned rectangle. */
function drawRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  colour: string,
): void {
  ctx.fillStyle = colour;
  ctx.fillRect(x, y, w, h);
}

export function buildPlaceholderAtlas(): PlaceholderAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;

  const frames: Record<string, Frame> = {};
  let cursorY = PAD;

  /** Allocate a frame for a just-drawn graphic, advancing the cursor. */
  function allocate(name: string, x: number, y: number, w: number, h: number): void {
    frames[name] = { x, y, w, h };
    cursorY = Math.max(cursorY, y + h + PAD);
    if (cursorY > ATLAS_SIZE - PAD) {
      throw new Error(`atlas: ran out of vertical space allocating ${name}`);
    }
  }

  /**
   * A shaded floor tile: base diamond, lit top-left rim, shadowed bottom-right
   * rim, and two tones of speckle so the ground reads as texture, not flat fill.
   */
  const floor = (name: string, colour: string, seed: number, dots: number) => {
    const cx = ATLAS_SIZE / 2;
    const cy = cursorY + HALF_TH;
    const r = drawDiamond(ctx, cx, cy, colour);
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
    allocate(name, r.x, r.y, r.w, r.h);
  };

  floor('floor/grass', '#6fa84f', 1, 36);
  floor('floor/dirt', '#8b6b4a', 2, 28);
  floor('floor/water', '#4a8fa8', 3, 14);
  floor('floor/stone', '#7f7f7f', 4, 22);

  // Cliff faces: darker vertical strips on each side of a tile.
  const cliffCol = '#4d4d4d';
  const cliffW = 10;
  const cliffH = 16;
  const cliffCX = ATLAS_SIZE / 2;
  const cliffCY = cursorY + HALF_TH;
  drawRect(ctx, cliffCX - HALF_TW, cliffCY - cliffH, cliffW, cliffH, cliffCol); // left
  drawRect(ctx, cliffCX + HALF_TW - cliffW, cliffCY - cliffH, cliffW, cliffH, cliffCol); // right
  allocate('cliff/side', cliffCX - HALF_TW, cliffCY - cliffH, cliffW, cliffH);
  cursorY = cliffCY + HALF_TH + PAD;

  // Slope: a ramp triangle placeholder (drawn as a half diamond).
  const slopeCX = ATLAS_SIZE / 2;
  const slopeCY = cursorY + HALF_TH;
  ctx.fillStyle = '#7a8a5a';
  ctx.beginPath();
  ctx.moveTo(slopeCX, slopeCY - HALF_TH);
  ctx.lineTo(slopeCX + HALF_TW, slopeCY);
  ctx.lineTo(slopeCX, slopeCY + HALF_TH);
  ctx.lineTo(slopeCX - HALF_TW, slopeCY);
  ctx.closePath();
  ctx.fill();
  allocate('slope/ramp', slopeCX - HALF_TW, slopeCY - HALF_TH, TILE_WIDTH, TILE_HEIGHT);
  cursorY = slopeCY + HALF_TH + PAD;

  // Entity placeholders: small coloured diamonds (foot-sized markers).
  const entity = (name: string, colour: string, size = 20) => {
    const cx = ATLAS_SIZE / 2;
    const cy = cursorY + size / 2;
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.moveTo(cx, cy - size / 2);
    ctx.lineTo(cx + size / 2, cy);
    ctx.lineTo(cx, cy + size / 2);
    ctx.lineTo(cx - size / 2, cy);
    ctx.closePath();
    ctx.fill();
    allocate(name, cx - size / 2, cy - size / 2, size, size);
    cursorY = cy + size / 2 + PAD;
  };

  entity('entity/tree', '#5a9a4a', 24);
  entity('entity/animal', '#8a6d4a', 20);
  entity('entity/villager', '#4a8fa8', 18);
  entity('entity/building', '#8b6b4a', 28);
  entity('entity/water', '#4a8fa8', 20);

  const texture = PIXI.Texture.from(canvas);
  texture.baseTexture.scaleMode = PIXI.SCALE_MODES.NEAREST;

  return { texture, frames };
}
