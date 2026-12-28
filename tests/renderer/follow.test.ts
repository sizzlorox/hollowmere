import { describe, it, expect } from 'vitest';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import type { PlaceEntity } from '../../src/renderer/frame.js';
import { Camera, HALF_ZOOM } from '../../src/renderer/camera.js';
import type { ScreenRect } from '../../src/renderer/camera.js';
import { FOLLOW_ZOOM, FollowSystem, type FollowSelection } from '../../src/renderer/follow.js';
import { GLIDE_MS } from '../../src/renderer/interpolate.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import { TOWN_MAX_ZOOM, VILLAGER_PAD, fitTown } from '../../src/renderer/town-frame.js';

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
    const { ctx, follow, camera, select } = setup([villager(3, 40, 50), villager(4, 7, 8)], {
      kind: 'villager',
      id: 3,
    });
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

  it("drops its tile when a building is picked instead, so nobody left there fades it; a click's own tile stays", () => {
    const { ctx, follow, select } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    expect(ctx.selected).not.toBeNull();
    select({ kind: 'building', id: 1 }); // the entity picker: no click, no new tile
    follow.update(ctx, 16);
    expect(ctx.selected).toBeNull();

    select({ kind: 'villager', id: 3 });
    follow.update(ctx, 32);
    const clicked = { tx: 40, ty: 50, kind: 'building' } as const;
    ctx.selected = clicked; // inspect.ts, then the UI selection
    select({ kind: 'building', id: 1 });
    follow.update(ctx, 48);
    expect(ctx.selected).toBe(clicked);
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
    const { ctx, camera, follow, select } = setup([villager(3, 40, 50), villager(4, 7, 8)], {
      kind: 'villager',
      id: 3,
    });
    follow.update(ctx, 0);
    camera.pan(5, 5);
    follow.update(ctx, 16);
    select({ kind: 'villager', id: 4 });
    follow.update(ctx, 32);
    expect(ctx.follow).toBe(true);
    expect(offCentre(camera, 7, 8)).toEqual(CENTRED);
  });

  it('a wheel zoom while following is kept: follow does not re-zoom each frame', () => {
    const { ctx, camera, follow } = setup([villager(3, 40, 50)], { kind: 'villager', id: 3 });
    follow.update(ctx, 0);
    camera.zoomTo(3); // the user wheels in on the followed villager
    follow.update(ctx, 16);
    ctx.entities = [villager(3, 41, 50)];
    follow.update(ctx, 1000 + GLIDE_MS);
    expect(camera.state.zoom).toBe(3);
    expect(ctx.follow).toBe(true);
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

/**
 * Seen in app-day495-work-running (seed 42, Y2 M5, 1280x800, Alden selected,
 * inspector open from x 970): follow kept the zoom 2 the opening camp framing
 * chose, so the view held a corner of the town, mostly forest, and only a few
 * of the 12 villagers. These are the villagers' tiles at day 495 10:00
 * (window.Hollowmere.villagers()); Alden (id 0) works the dairy on the town's
 * south-west edge.
 */
const DAY495: ReadonlyArray<[number, number, number]> = [
  [0, 121, 136],
  [1, 128, 125],
  [2, 121, 129],
  [3, 122, 128],
  [4, 123, 127],
  [5, 124, 126],
  [6, 124, 129],
  [7, 126, 133],
  [8, 127, 132],
  [9, 122, 137],
  [10, 123, 135],
  [11, 123, 136],
];
/** The canvas the day-495 frames had clear: under the HUD, left of the inspector. */
const DAY495_CLEAR: ScreenRect = { left: 0, top: 60, right: 970, bottom: 800 };

/** Villagers whose whole sprite (foot, the drawn tile's centre, padded by
 *  VILLAGER_PAD) lies in `clear`. */
function villagersInView(camera: Camera, entities: ReadonlyArray<PlaceEntity>, clear: ScreenRect): number {
  const z = camera.state.zoom;
  const p = VILLAGER_PAD;
  return entities.filter((e) => {
    if (e.kind !== 'villager') return false;
    const s = camera.toScreen(e.tx + 1, e.ty);
    return (
      s.x - p.left * z >= clear.left &&
      s.x + p.right * z <= clear.right &&
      s.y - p.top * z >= clear.top &&
      s.y + p.bottom * z <= clear.bottom
    );
  }).length;
}

/** Screen offset of a flat tile's centre from the canvas centre. */
function offCentreFlat(camera: Camera, x: number, y: number): { dx: number; dy: number } {
  const s = camera.toScreen(x + 1, y);
  return { dx: s.x - camera.width / 2, dy: s.y - camera.height / 2 };
}

describe('FollowSystem zoom: following keeps the town in view', () => {
  const flat = { getTile: () => ({ elevation: 0 }) };
  /** The page at day 495: the camera as the opening framing left it on the
   *  8-settler camp (zoom TOWN_MAX_ZOOM), then the URL selects Alden. */
  function day495() {
    const camera = new Camera(1280, 800);
    const camp = Array.from({ length: 8 }, (_, i) => villager(100 + i, 121 + (i % 3), 130 + Math.floor(i / 3)));
    fitTown(camera, camp, DAY495_CLEAR);
    const entities = DAY495.map(([id, x, y]) => villager(id, x, y));
    const ctx = { camera, world: flat, entities, selected: null, follow: false } as unknown as RendererContext;
    let selected: FollowSelection = { kind: 'villager', id: 0 };
    const follow = new FollowSystem(() => selected);
    return {
      camera,
      ctx,
      entities,
      follow,
      select: (s: FollowSelection) => {
        selected = s;
      },
    };
  }

  it('the opening camp framing is zoomed in past FOLLOW_ZOOM (what the day-495 frames held)', () => {
    const { camera } = day495();
    expect(camera.state.zoom).toBe(TOWN_MAX_ZOOM);
    expect(TOWN_MAX_ZOOM).toBeGreaterThan(FOLLOW_ZOOM);
  });

  it('selecting a villager on the framed view zooms out to FOLLOW_ZOOM: most of the day-495 town is in view', () => {
    const { camera, ctx, entities, follow } = day495();
    follow.update(ctx, 0);
    expect(camera.state.zoom).toBe(FOLLOW_ZOOM);
    expect(offCentreFlat(camera, 121, 136)).toEqual({ dx: 0, dy: 0 });
    // At the old zoom 2 only 4 of the 12 fit; several at work at once needs half.
    expect(villagersInView(camera, entities, DAY495_CLEAR)).toBeGreaterThanOrEqual(entities.length / 2);
  });

  it('selecting a villager on a town framed at half size comes in to FOLLOW_ZOOM', () => {
    const { camera, ctx, follow } = day495();
    camera.frame({ left: -900, top: -500, right: 900, bottom: 500 }, DAY495_CLEAR, HALF_ZOOM);
    follow.update(ctx, 0);
    expect(camera.state.zoom).toBe(FOLLOW_ZOOM);
  });

  it('a zoom the user wheeled to is theirs: selecting a villager keeps it', () => {
    const { camera, ctx, follow, select } = day495();
    camera.zoomTo(3);
    follow.update(ctx, 0);
    expect(camera.state.zoom).toBe(3);
    select({ kind: 'villager', id: 7 });
    follow.update(ctx, 16);
    expect(camera.state.zoom).toBe(3);
  });

  it('selecting a building does not change the zoom', () => {
    const { camera, ctx, follow, select } = day495();
    select({ kind: 'building', id: 2 });
    follow.update(ctx, 0);
    expect(camera.state.zoom).toBe(TOWN_MAX_ZOOM);
  });
});
