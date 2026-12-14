import { describe, it, expect } from 'vitest';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import type { PlaceEntity } from '../../src/renderer/frame.js';
import { Camera } from '../../src/renderer/camera.js';
import { FollowSystem, type FollowSelection } from '../../src/renderer/follow.js';
import { GLIDE_MS } from '../../src/renderer/interpolate.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';

const W = 960;
const H = 640;

function villager(id: number, tx: number, ty: number): PlaceEntity {
  return { id, kind: 'villager', tx, ty, season: 'Summer', direction: 0, action: 'walk' };
}
function deer(id: number, tx: number, ty: number): PlaceEntity {
  return { id: 200000 + id, kind: 'animal', tx, ty, season: 'Summer', direction: 0, action: 'flee', species: 'deer' };
}

/** Every tile is raised to this elevation, as on a hill: entities are drawn
 *  lifted by it, so follow has to centre on the lifted position. */
const ELEVATION = 0.5;
const hill = { getTile: () => ({ elevation: ELEVATION }) };

/** Screen offset from the screen centre to where an entity standing at the
 *  (possibly fractional) tile (x, y) has its foot: the drawn tile's centre. */
function offCentre(camera: Camera, x: number, y: number): { dx: number; dy: number } {
  const z = camera.state.zoom;
  const s = camera.toScreen(x, y, ELEVATION);
  return { dx: s.x + HALF_TW * z - W / 2, dy: s.y + HALF_TH * z - H / 2 };
}
const CENTRED = { dx: 0, dy: 0 };

function setup(entities: PlaceEntity[], selection: FollowSelection) {
  const camera = new Camera(W, H);
  camera.focus(0, 0);
  const ctx = { camera, world: hill, entities, selected: null, follow: false } as unknown as RendererContext;
  let selected = selection;
  const follow = new FollowSystem(() => selected);
  return {
    ctx,
    camera,
    follow,
    select: (s: FollowSelection) => {
      selected = s;
    },
  };
}

describe('FollowSystem', () => {
  it('centres a newly selected villager on screen and turns follow on', () => {
    for (const zoom of [1, 2, 3]) {
      const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
      camera.zoomTo(zoom);
      follow.update(ctx, 0);
      expect(ctx.follow).toBe(true);
      expect(offCentre(camera, 40, 50)).toEqual(CENTRED);
      expect(ctx.selected).toEqual({ tx: 40, ty: 50 });
    }
  });

  it('with terrain art loaded, centres on the flat tile: autotiled ground and what stands on it are drawn unlifted', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    ctx.art = {} as RendererContext['art'];
    ctx.artReady = true;
    follow.update(ctx, 0);
    const s = camera.toScreen(40, 50, 0);
    expect({ dx: s.x + HALF_TW - W / 2, dy: s.y + HALF_TH - H / 2 }).toEqual(CENTRED);
  });

  it('tracks a moving villager each frame using its interpolated position', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    camera.zoomTo(2);
    follow.update(ctx, 0);
    ctx.entities = [villager(3, 41, 50)]; // next sim tick: one step east
    follow.update(ctx, 1000);
    expect(offCentre(camera, 40, 50)).toEqual(CENTRED); // the step starts gliding now
    follow.update(ctx, 1000 + GLIDE_MS / 2);
    // mid-glide: centred between the tiles, where the sprite is drawn, not snapped to either
    expect(offCentre(camera, 40.5, 50)).toEqual(CENTRED);
    expect(offCentre(camera, 41, 50)).not.toEqual(CENTRED);
    follow.update(ctx, 1000 + GLIDE_MS);
    expect(offCentre(camera, 41, 50)).toEqual(CENTRED);
    expect(ctx.selected).toEqual({ tx: 41, ty: 50 });
  });

  it('counts the steps it followed a moving villager; a pan or a new selection starts over', () => {
    const { ctx, follow, camera, select } = setup([villager(3, 40, 50), villager(4, 7, 8)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    expect(follow.followedSteps).toBe(0);
    follow.update(ctx, 16); // standing still is no step
    expect(follow.followedSteps).toBe(0);
    ctx.entities = [villager(3, 41, 50), villager(4, 7, 8)];
    follow.update(ctx, 1000);
    ctx.entities = [villager(3, 42, 51), villager(4, 7, 8)];
    follow.update(ctx, 2000);
    expect(follow.followedSteps).toBe(2);
    camera.pan(3, 0); // the user takes the camera: no longer following
    follow.update(ctx, 2016);
    expect(follow.followedSteps).toBe(0);
    ctx.follow = true; // F again
    follow.update(ctx, 2032);
    ctx.entities = [villager(3, 43, 51), villager(4, 7, 8)];
    follow.update(ctx, 3000);
    expect(follow.followedSteps).toBe(1);
    select({ kind: 'villager', id: 4 });
    follow.update(ctx, 3016);
    expect(follow.followedSteps).toBe(0);
  });

  it('follows an individual animal by its ecology id, not another of its herd', () => {
    const herd = [deer(1, 10, 10), deer(2, 20, 20)];
    const { ctx, camera, follow } = setup(herd, { kind: 'animal', id: 2 });
    follow.update(ctx, 0);
    expect(offCentre(camera, 20, 20)).toEqual(CENTRED);
  });

  it('panning cancels follow: the camera stays where the user put it', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    camera.dragBy(200, 0); // user drags the map
    const panned = camera.state;
    ctx.entities = [villager(3, 41, 50)];
    follow.update(ctx, 1000);
    follow.update(ctx, 1000 + GLIDE_MS);
    expect(ctx.follow).toBe(false);
    expect(camera.state).toEqual(panned);
  });

  it('a programmatic camera move (the one-time camp focus) does not cancel follow', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    camera.focus(128, 128);
    follow.update(ctx, 16);
    expect(ctx.follow).toBe(true);
    expect(offCentre(camera, 40, 50)).toEqual(CENTRED);
  });

  it('toggling follow back on recentres on the selected entity', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    camera.pan(5, 5);
    follow.update(ctx, 16);
    expect(ctx.follow).toBe(false);
    ctx.follow = true; // F key
    follow.update(ctx, 32);
    expect(ctx.follow).toBe(true);
    expect(offCentre(camera, 40, 50)).toEqual(CENTRED);
  });

  it('does not move the camera for buildings, tiles or trees', () => {
    const { ctx, camera, follow, select } = setup([villager(3, 40, 50)], { kind: 'building', id: 0 });
    const start = camera.state;
    follow.update(ctx, 0);
    expect(camera.state).toEqual(start);
    select({ kind: 'tile', id: null });
    follow.update(ctx, 16);
    select({ kind: 'tree', id: null });
    follow.update(ctx, 32);
    expect(camera.state).toEqual(start);
  });

  it('switches to a newly selected entity even after a pan', () => {
    const { ctx, camera, follow, select } = setup([villager(3, 40, 50), villager(4, 7, 8)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    camera.pan(5, 5);
    follow.update(ctx, 16);
    select({ kind: 'villager', id: 4 });
    follow.update(ctx, 32);
    expect(ctx.follow).toBe(true);
    expect(offCentre(camera, 7, 8)).toEqual(CENTRED);
  });

  it('holds the camera while the followed entity is gone; a pan meanwhile still cancels', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    ctx.entities = [];
    follow.update(ctx, 16);
    expect(offCentre(camera, 40, 50)).toEqual(CENTRED);
    camera.pan(1, 0);
    const panned = camera.state;
    ctx.entities = [villager(3, 40, 50)];
    follow.update(ctx, 32);
    expect(camera.state).toEqual(panned);
  });
});
