import { describe, it, expect, vi, afterEach } from 'vitest';
import * as PIXI from 'pixi.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import type { DrawCommand, PlaceEntity } from '../../src/renderer/frame.js';
import { Camera } from '../../src/renderer/camera.js';
import { FollowSystem } from '../../src/renderer/follow.js';
import { SelectionMarkerSystem } from '../../src/renderer/systems/selection.js';
import { walkGlide } from '../../src/renderer/interpolate.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';

/**
 * The frame renderer's glide sees every villager, so its sprites keep pace
 * with the stream. The follow camera and the selection ring draw only the
 * selected one, but must still be where its sprite is.
 */

const FRAME_MS = 1000 / 60;
const villager = (id: number, tx: number): PlaceEntity => ({
  id,
  kind: 'villager',
  tx,
  ty: id,
  season: 'Summer',
  direction: 0,
  action: 'walk',
});

/** Frames at 30x and 100x (2 and 6 tiles a frame): villager 2 always walks;
 *  villager 1, the selected one, stands a second and then sets off. */
function* stream(perFrame: number): Generator<{ now: number; entities: PlaceEntity[] }> {
  let walked = 0;
  for (let f = 1; f <= 300; f++) {
    if (f % 100 >= 60) walked += perFrame;
    yield { now: f * FRAME_MS, entities: [villager(1, walked), villager(2, (f % 2) * perFrame)] };
  }
}

/** The command of a villager's sprite, on its tile (frame.ts). */
function command(e: PlaceEntity, zoom: number): DrawCommand {
  return {
    kind: 'entity',
    entityKind: 'villager',
    id: e.id,
    key: `villager:${e.id}`,
    tx: e.tx,
    ty: e.ty,
    x: (e.tx - e.ty) * HALF_TW * zoom,
    y: (e.tx + e.ty) * HALF_TH * zoom,
    anchor: [8, 24],
    zIndex: 1,
  } as DrawCommand;
}

/** Where the frame renderer draws villager 1, frame by frame. */
function spriteOf() {
  const glide = walkGlide();
  return (entities: PlaceEntity[], now: number) => {
    let mine = { x: 0, y: 0 };
    for (const e of entities) {
      const p = glide.at(`villager:${e.id}`, e.tx, e.ty, now);
      if (e.id === 1) mine = p;
    }
    return mine;
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each([2, 6])('at %i tiles a frame', (perFrame) => {
  it('the follow camera stays on the sprite of the followed villager', () => {
    const camera = new Camera(960, 640);
    const centred = vi.spyOn(camera, 'centreOnTile');
    const ctx = {
      camera,
      world: { getTile: () => ({ elevation: 0 }) },
      entities: [],
      selected: null,
      follow: false,
    } as unknown as RendererContext;
    const follow = new FollowSystem(() => ({ kind: 'villager', id: 1 }));
    const sprite = spriteOf();
    let worst = 0;
    for (const { now, entities } of stream(perFrame)) {
      ctx.entities = entities;
      follow.update(ctx, now);
      const s = sprite(entities, now);
      const [x, y] = centred.mock.calls.at(-1)!;
      worst = Math.max(worst, Math.hypot(x - s.x, y - s.y));
    }
    expect(worst).toBeCloseTo(0, 6);
  });

  it('the selection ring stays under the sprite of the selected villager', () => {
    const camera = new Camera(960, 640);
    const zoom = camera.state.zoom;
    const marker = new SelectionMarkerSystem(() => ({ kind: 'villager', id: 1, x: null, y: null }));
    const ctx = { camera, entities: [], worldContainer: new PIXI.Container() } as unknown as RendererContext;
    marker.onInit(ctx);
    const rings = vi.spyOn(PIXI.Graphics.prototype, 'ellipse');
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const sprite = spriteOf();
    let worst = 0;
    for (const frame of stream(perFrame)) {
      now = frame.now;
      ctx.entities = frame.entities;
      rings.mockClear();
      marker.onFrame(
        ctx,
        frame.entities.map((e) => command(e, zoom)),
      );
      const s = sprite(frame.entities, now);
      const [ringX] = rings.mock.calls[0]!;
      // The ring is centred half a tile right of the gliding command's x.
      worst = Math.max(worst, Math.abs(ringX - (s.x - s.y + 1) * HALF_TW * zoom));
    }
    expect(worst).toBeLessThan(2); // whole pixels
  });
});
