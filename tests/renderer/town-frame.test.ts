import { describe, it, expect } from 'vitest';
import { Camera } from '../../src/renderer/camera.js';
import { TownFraming, TOWN_PAD } from '../../src/renderer/town-frame.js';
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
const camp = [at('building', 1, 100, 100), at('building', 2, 103, 101), at('villager', 1, 101, 103), at('villager', 2, 99, 100), at('villager', 3, 102, 98)];
/** The same place a year on: spread out, with a woodcutter far to the east. */
const town = [...camp, at('building', 3, 112, 96), at('building', 4, 94, 106), at('villager', 4, 114, 94)];

/** Every entity's foot, padded like a sprite, lies in the clear map. */
function framed(cam: Camera, entities: PlaceEntity[]): boolean {
  const z = cam.state.zoom;
  return entities.every((e) => {
    const s = cam.toScreen(e.tx, e.ty);
    return s.x - TOWN_PAD.left * z >= CLEAR.left && s.x + TOWN_PAD.right * z <= CLEAR.right && s.y - TOWN_PAD.top * z >= CLEAR.top && s.y + TOWN_PAD.bottom * z <= CLEAR.bottom;
  });
}

describe('TownFraming', () => {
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

  it('re-frames when the world fast-forwards to a bigger town, if the camera was left alone', () => {
    const cam = new Camera(W, H);
    const f = new TownFraming();
    f.update(cam, camp, () => CLEAR);
    expect(framed(cam, town)).toBe(false);
    expect(f.update(cam, camp, () => CLEAR)).toBe(false); // same town: no work
    expect(f.update(cam, town, () => CLEAR)).toBe(true);
    expect(framed(cam, town)).toBe(true);
  });

  it('never moves a camera the player has moved', () => {
    for (const touch of [(c: Camera) => c.dragBy(40, 0), (c: Camera) => c.zoomTo(c.state.zoom === 1 ? 2 : 1), (c: Camera) => c.focus(7, 7)]) {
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
