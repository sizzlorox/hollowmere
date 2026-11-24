import * as PIXI from 'pixi.js';

export const TILE_WIDTH = 64;
export const TILE_HEIGHT = 32;

export function createApp(canvas: HTMLCanvasElement): PIXI.Application {
  return new PIXI.Application({ canvas, width: 800, height: 600 });
}
