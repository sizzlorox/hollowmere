import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildingFootprint } from '../../src/renderer/atlas.js';
import { Camera, HALF_ZOOM } from '../../src/renderer/camera.js';
import { TownFraming, TOWN_PAD, VILLAGER_PAD, fitTown } from '../../src/renderer/town-frame.js';
import type { PlaceEntity } from '../../src/renderer/frame.js';

const W = 1280;
const H = 800;
/** The 1280x800 page's clear map with the side panels folded. */
const CLEAR = { left: 0, top: 130, right: 1280, bottom: 760 };

const at = (kind: PlaceEntity['kind'], id: number, tx: number, ty: number): PlaceEntity => ({
  id,
  kind,
  tx,
  ty,
  season: 'Spring',
  direction: 0,
  action: '',
  ...(kind === 'building' ? { buildingType: 'house' } : {}),
});

/** A founding camp: 2 tents and 3 settlers. */
const camp = [
  at('building', 1, 100, 100),
  at('building', 2, 103, 101),
  at('villager', 1, 101, 103),
  at('villager', 2, 99, 100),
  at('villager', 3, 102, 98),
];
/** The same place a year on: spread out, with a woodcutter far to the east. */
const town = [...camp, at('building', 3, 112, 96), at('building', 4, 94, 106), at('villager', 4, 114, 94)];

/** Every entity's foot, padded like a sprite, lies in the clear map. */
function framed(cam: Camera, entities: PlaceEntity[]): boolean {
  const z = cam.state.zoom;
  return entities.every((e) => {
    const s = cam.toScreen(e.tx + 1, e.ty); // the tile's centre, where feet stand
    return (
      s.x - TOWN_PAD.left * z >= CLEAR.left &&
      s.x + TOWN_PAD.right * z <= CLEAR.right &&
      s.y - TOWN_PAD.top * z >= CLEAR.top &&
      s.y + TOWN_PAD.bottom * z <= CLEAR.bottom
    );
  });
}

/** Every villager's foot padded like a villager sprite (VILLAGER_PAD), and
 *  every building's like a building (TOWN_PAD), lies in the clear map. */
function framedBySprite(cam: Camera, entities: PlaceEntity[]): boolean {
  const z = cam.state.zoom;
  return entities.every((e) => {
    const pad = e.kind === 'villager' ? VILLAGER_PAD : TOWN_PAD;
    const s = cam.toScreen(e.tx + 1, e.ty); // the tile's centre, where feet stand
    return (
      s.x - pad.left * z >= CLEAR.left &&
      s.x + pad.right * z <= CLEAR.right &&
      s.y - pad.top * z >= CLEAR.top &&
      s.y + pad.bottom * z <= CLEAR.bottom
    );
  });
}

describe('TownFraming', () => {
  it('pads villagers enough for every villager frame in the manifest', () => {
    // Each villager sheet's frame, measured from its foot anchor: the pad
    // must hold the biggest (the 68x68 work frames) whole.
    const dir = join(__dirname, '..', '..', 'assets', 'manifest.d');
    let frames = 0;
    for (const file of readdirSync(dir).filter((f) => f.startsWith('villager-') && f.endsWith('.json'))) {
      const { assets } = JSON.parse(readFileSync(join(dir, file), 'utf8')) as {
        assets: Record<string, { anchor?: [number, number]; frameData?: { frameWidth: number; frameHeight: number } }>;
      };
      for (const a of Object.values(assets)) {
        if (!a.anchor || !a.frameData) continue;
        frames += 1;
        const [ax, ay] = a.anchor;
        expect(VILLAGER_PAD.left).toBeGreaterThanOrEqual(ax);
        expect(VILLAGER_PAD.right).toBeGreaterThanOrEqual(a.frameData.frameWidth - ax);
        expect(VILLAGER_PAD.top).toBeGreaterThanOrEqual(ay);
        expect(VILLAGER_PAD.bottom).toBeGreaterThanOrEqual(a.frameData.frameHeight - ay);
      }
    }
    expect(frames).toBeGreaterThan(10);
  });

  it('waits for a town and a measurable clear map, then frames it', () => {
    const cam = new Camera(W, H);
    cam.focus(500, 500);
    const f = new TownFraming();
    expect(f.update(cam, [at('tree', 9, 10, 10)], () => CLEAR)).toBe(false);
    expect(f.update(cam, camp, () => null)).toBe(false);
    expect(cam.state).toEqual({ x: 500, y: 500, zoom: 1 });
    expect(f.update(cam, camp, () => CLEAR)).toBe(true);
    expect(framed(cam, camp)).toBe(true);
  });

  it('does not walk the entity list again while the list and the camera stay the same', () => {
    // The sim feed hands over a new list per state (20,000+ entities); frames
    // in between see the same list and must not re-scan it every frame.
    const cam = new Camera(W, H);
    const f = new TownFraming();
    let walks = 0;
    const list = [...camp];
    const iterate = list[Symbol.iterator].bind(list);
    list[Symbol.iterator] = () => {
      walks++;
      return iterate();
    };
    expect(f.update(cam, list, () => CLEAR)).toBe(true);
    expect(f.update(cam, list, () => CLEAR)).toBe(false);
    const settled = walks;
    for (let i = 0; i < 5; i++) expect(f.update(cam, list, () => CLEAR)).toBe(false);
    expect(walks).toBe(settled);
    // A new list (next sim state) with a villager gone off view is still seen.
    const left = [...camp.slice(0, 4), at('villager', 3, 113, 95)];
    expect(f.update(cam, left, () => CLEAR)).toBe(true);
    expect(framed(cam, left)).toBe(true);
  });

  it('re-frames when the world fast-forwards to a bigger town, if the camera was left alone', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    f.update(cam, camp, () => CLEAR);
    expect(framed(cam, town)).toBe(false);
    expect(f.update(cam, camp, () => CLEAR)).toBe(false); // same town: no work
    expect(f.update(cam, town, () => CLEAR)).toBe(true);
    expect(framed(cam, town)).toBe(true);
  });

  it('re-frames an untouched view when the canvas changes size', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    f.update(cam, town, () => CLEAR);
    cam.resize(1920, 1080);
    const wide = { left: 0, top: 130, right: 1920, bottom: 1040 };
    expect(f.update(cam, town, () => wide)).toBe(true);
    const fresh = new Camera(1920, 1080);
    fitTown(fresh, town, wide);
    expect(cam.state).toEqual(fresh.state);
  });

  // Day 1 (seed 42): the view framed the 8 settlers at the fire, zoom 2;
  // by 07:00 they had walked out to chop and gather 7-14 tiles away and the
  // view showed an empty camp. The town is the same size, but its people left
  // the frame: frame them again.
  it('re-frames when a settler walks out of view, but not for a step inside it', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    f.update(cam, camp, () => CLEAR);
    const near = camp.map((e) => (e.kind === 'villager' && e.id === 1 ? { ...e, tx: e.tx + 1 } : e));
    expect(framed(cam, near)).toBe(true);
    const before = cam.state;
    expect(f.update(cam, near, () => CLEAR)).toBe(false);
    expect(cam.state).toEqual(before);
    const out = camp.map((e) => (e.kind === 'villager' && e.id === 2 ? { ...e, tx: e.tx - 14, ty: e.ty + 3 } : e));
    expect(framed(cam, out)).toBe(false);
    expect(f.update(cam, out, () => CLEAR)).toBe(true);
    expect(framed(cam, out)).toBe(true);
  });

  // Day 2 (seed 42, 07:00): the settlers stand 16 tiles apart top to bottom
  // round the camp. Padded with roof room (TOWN_PAD) that is too tall for the
  // clear map even at zoom 1, so the framing gave up following them; padded
  // as the 68 px villager sprites they are, the camp and all 8 fit, and the
  // view keeps up as they walk on.
  it('frames settlers by their own sprite size, so a spread camp fits and stays followed', () => {
    const spread = [
      at('building', 1, 100, 100),
      at('building', 2, 103, 101),
      at('villager', 1, 95, 95),
      at('villager', 2, 111, 111),
      at('villager', 3, 108, 96),
      at('villager', 4, 96, 107),
    ];
    const cam = new Camera(W, H);
    const f = new TownFraming();
    expect(f.update(cam, spread, () => CLEAR)).toBe(true);
    expect(cam.state.zoom).toBe(1);
    expect(framedBySprite(cam, spread)).toBe(true);
    expect(framed(cam, spread)).toBe(false); // roof room on everyone would not fit
    // A settler walks on to a tree 6 tiles further east: still framed.
    const walked = spread.map((e) => (e.kind === 'villager' && e.id === 3 ? { ...e, tx: e.tx + 6, ty: e.ty - 2 } : e));
    expect(framedBySprite(cam, walked)).toBe(false);
    expect(f.update(cam, walked, () => CLEAR)).toBe(true);
    expect(framedBySprite(cam, walked)).toBe(true);
  });

  it('does not chase villagers step by step round a town too big to fit', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    const sprawl = [...camp, at('villager', 7, 160, 40), at('villager', 8, 40, 160)];
    expect(f.update(cam, sprawl, () => CLEAR)).toBe(true);
    expect(framed(cam, sprawl)).toBe(false); // too big even at zoom 1
    const walked = sprawl.map((e) => (e.kind === 'villager' && e.id === 7 ? { ...e, tx: e.tx + 1 } : e));
    expect(f.update(cam, walked, () => CLEAR)).toBe(false);
  });

  it('never follows a settler out of a view the player has moved', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    f.update(cam, camp, () => CLEAR);
    cam.dragBy(40, 0);
    const mine = cam.state;
    const out = camp.map((e) => (e.kind === 'villager' && e.id === 2 ? { ...e, tx: e.tx - 14 } : e));
    expect(f.update(cam, out, () => CLEAR)).toBe(false);
    expect(cam.state).toEqual(mine);
  });

  it('never moves a camera the player has moved', () => {
    for (const touch of [
      (c: Camera) => c.dragBy(40, 0),
      (c: Camera) => c.zoomTo(c.state.zoom === 1 ? 2 : 1),
      (c: Camera) => c.focus(7, 7),
    ]) {
      const cam = new Camera(W, H);
      const f = new TownFraming();
      f.update(cam, camp, () => CLEAR);
      touch(cam);
      const mine = cam.state;
      expect(f.update(cam, town, () => CLEAR)).toBe(false);
      expect(cam.state).toEqual(mine);
    }
  });
});

/** The buildings of seed 42 on day 1010 (type: tiles), quarry far east. */
const DAY1010_BUILDINGS: Record<string, [number, number][]> = {
  stoneHouse: [
    [124, 128],
    [120, 130],
    [110, 122],
  ],
  hunterLodge: [[128, 124]],
  woodcutter: [[121, 128]],
  well: [[124, 125]],
  mill: [[123, 130]],
  bakery: [[122, 126]],
  dairy: [[124, 132]],
  field: [
    [124, 122],
    [122, 133],
    [118, 124],
    [113, 123],
    [112, 121],
    [117, 121],
    [114, 120],
    [113, 135],
    [111, 119],
    [109, 120],
    [116, 119],
    [107, 129],
    [105, 128],
    [108, 131],
    [116, 136],
  ],
  potter: [[122, 123]],
  herbalist: [[126, 123]],
  tailor: [[118, 128]],
  tanner: [[119, 126]],
  smithy: [[117, 130]],
  bloomery: [[119, 132]],
  charcoalKiln: [[120, 134]],
  storehouse: [[114, 130]],
  mine: [[116, 132]],
  fisherHut: [[118, 114]],
  woodenHouse: [
    [115, 128],
    [112, 125],
    [110, 126],
    [108, 127],
    [114, 133],
    [114, 137],
  ],
  foragerHut: [[111, 128]],
  cellar: [[113, 127]],
  townBoard: [[115, 125]],
  tradingPost: [[116, 123]],
  bridge: [[119, 111]],
  tavern: [[109, 124]],
  malthouse: [[106, 126]],
  brewhouse: [[110, 130]],
  chapel: [[112, 131]],
  school: [[111, 133]],
  quarry: [[142, 98]],
  burialGround: [[117, 134]],
};
const DAY1010_PEOPLE: [number, number][] = [
  [116, 137],
  [128, 125],
  [121, 129],
  [107, 130],
  [125, 129],
  [124, 124],
  [115, 128],
  [108, 132],
  [129, 126],
  [109, 126],
];

function day1010(): PlaceEntity[] {
  let id = 0;
  const buildings = Object.entries(DAY1010_BUILDINGS).flatMap(([buildingType, tiles]) =>
    tiles.map(([x, y]) => ({ ...at('building', id++, x, y), buildingType })),
  );
  return [...buildings, ...DAY1010_PEOPLE.map(([x, y], i) => at('villager', i, x, y))];
}

/** Entities whose padded footprint or feet lie wholly inside `clear`. Feet
 *  stand on the tile's centre, which projects from (tx + 1, ty). */
function inClear(cam: Camera, entities: PlaceEntity[], clear: typeof CLEAR): PlaceEntity[] {
  const z = cam.state.zoom;
  return entities.filter((e) => {
    const pad = e.kind === 'villager' ? VILLAGER_PAD : TOWN_PAD;
    const { w, h } = e.kind === 'villager' ? { w: 1, h: 1 } : buildingFootprint(e.buildingType);
    return [
      [0, 0],
      [w - 1, 0],
      [0, h - 1],
      [w - 1, h - 1],
    ].every(([dx, dy]) => {
      const s = cam.toScreen(e.tx + dx + 1, e.ty + dy);
      return (
        s.x - pad.left * z >= clear.left &&
        s.x + pad.right * z <= clear.right &&
        s.y - pad.top * z >= clear.top &&
        s.y + pad.bottom * z <= clear.bottom
      );
    });
  });
}
const buildingsOf = (entities: PlaceEntity[]): PlaceEntity[] => entities.filter((e) => e.kind === 'building');

describe('fitTown on a town with a far-off work site (seed 42, day 1010)', () => {
  it('puts every building and villager in the clear map, at the half-size view', () => {
    const town = day1010();
    const cam = new Camera(W, H);
    fitTown(cam, town, CLEAR);
    expect(inClear(cam, town, CLEAR)).toHaveLength(town.length);
    expect(cam.state.zoom).toBe(HALF_ZOOM);
  });

  it('keeps the full-size view for the same town without its quarry', () => {
    const town = day1010().filter((e) => e.buildingType !== 'quarry');
    const cam = new Camera(W, H);
    fitTown(cam, town, CLEAR);
    expect(inClear(cam, town, CLEAR)).toHaveLength(town.length);
    expect(cam.state.zoom).toBe(1);
  });

  it('on a phone-wide screen, where the town cannot fit, frames the houses and not the empty ground towards the quarry', () => {
    const town = day1010();
    const cam = new Camera(390, 800);
    const clear = { left: 0, top: 200, right: 390, bottom: 760 };
    fitTown(cam, town, clear);
    const seen = inClear(cam, town, clear);
    expect(seen.some((e) => e.buildingType === 'quarry')).toBe(false);
    expect(buildingsOf(seen).length).toBeGreaterThan(buildingsOf(town).length / 2);
  });

  it('frames the nearest building even on a clear map too small for one', () => {
    const cam = new Camera(200, 200);
    fitTown(cam, [at('building', 1, 10, 10)], { left: 80, top: 80, right: 120, bottom: 120 });
    const s = cam.toScreen(10, 10);
    expect(s.x).toBeGreaterThan(80);
    expect(s.x).toBeLessThan(120);
  });

  it('one villager far away neither shrinks the town nor pushes a building or the others out of view', () => {
    const far = at('villager', 99, 180, 60);
    const cam = new Camera(W, H);
    fitTown(cam, [...town, far], CLEAR);
    expect(cam.state.zoom).toBe(1);
    expect(inClear(cam, town, CLEAR)).toHaveLength(town.length);
  });

  // Seed 42, day 1, 10:00: two tents, the settlers out at their chores 1280 px
  // apart on screen, more than zoom 1 can show on a 1280 px page.
  it('goes to the half-size view for settlers spread wider than the screen', () => {
    const people: [number, number][] = [
      [128, 125],
      [129, 124],
      [118, 128],
      [128, 118],
      [134, 114],
      [120, 136],
      [135, 115],
      [136, 136],
    ];
    const spread = [
      at('building', 1, 124, 128),
      at('building', 2, 128, 124),
      ...people.map(([x, y], i) => at('villager', i, x, y)),
    ];
    const cam = new Camera(W, H);
    fitTown(cam, spread, { ...CLEAR, right: 1200 });
    expect(cam.state.zoom).toBe(HALF_ZOOM);
    expect(inClear(cam, spread, { ...CLEAR, right: 1200 })).toHaveLength(spread.length);
  });

  // Seed 42, day 1, 10:00: a settler's foot was 26 px from the right edge and
  // the view stayed, his sprite (46 px each side of the foot) cut.
  it('re-frames when a villager sprite, not just its tile, crosses the edge of the clear map', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    f.update(cam, camp, () => CLEAR);
    const before = cam.state.zoom;
    // Walk east along the screen, half a tile width a step, until the sprite
    // no longer fits.
    let walked = camp;
    for (let step = 1; inClear(cam, walked, CLEAR).length === walked.length; step++) {
      walked = camp.map((e) =>
        e.kind === 'villager' && e.id === 3
          ? { ...e, tx: e.tx + Math.ceil(step / 2), ty: e.ty - Math.floor(step / 2) }
          : e,
      );
    }
    expect(f.update(cam, walked, () => CLEAR)).toBe(true);
    expect(cam.state.zoom).toBeLessThanOrEqual(before);
    expect(inClear(cam, walked, CLEAR)).toHaveLength(walked.length);
  });

  it('lets the wheel out to half size on a town that grew too wide after the player took the camera', () => {
    const f = new TownFraming();
    const cam = new Camera(W, H);
    f.update(cam, camp, () => CLEAR);
    cam.pan(1, 0);
    cam.zoomTo(1);
    cam.zoomOut();
    expect(cam.state.zoom).toBe(1); // the camp fits at full size: no half step
    f.update(cam, day1010(), () => CLEAR);
    expect(cam.state.zoom).toBe(1); // the view stays the player's
    cam.zoomOut();
    expect(cam.state.zoom).toBe(HALF_ZOOM);
  });

  it('re-frames in full size when the far site is gone again', () => {
    const f = new TownFraming();
    const cam = new Camera(W, H);
    f.update(cam, day1010(), () => CLEAR);
    expect(cam.state.zoom).toBe(HALF_ZOOM);
    f.update(
      cam,
      day1010().filter((e) => e.buildingType !== 'quarry'),
      () => CLEAR,
    );
    expect(cam.state.zoom).toBe(1);
  });
});
