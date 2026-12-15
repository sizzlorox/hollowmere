/**
 * The see-through fade rule: a building or tree in front of the watched
 * villager fades only when it really hides the villager's body, and then
 * only partly. The first cases are the draw commands of the live frames that
 * ghosted a building which hid nothing (seed 42, day 495 and day 200, zoom 2):
 * art with no sub-frame (frame null) fell back to a placeholder's size, up to
 * 256 px wide, and one point on its edge counted as covered.
 */
import { describe, expect, it } from 'vitest';
import { fadeOccluders, SEE_THROUGH_ALPHA } from '../../src/renderer/see-through.js';
import { LAYER_ENTITY, type DrawCommand, type EntityKind } from '../../src/renderer/frame-types.js';

let nextId = 1;
function cmd(
  entityKind: EntityKind,
  tx: number,
  ty: number,
  x: number,
  y: number,
  placeholder: string,
  anchor: [number, number],
  frame: DrawCommand['frame'],
  zIndex: number,
): DrawCommand {
  const id = nextId++;
  return {
    key: `${LAYER_ENTITY}:${entityKind}:${id}`,
    layer: LAYER_ENTITY,
    tx,
    ty,
    x,
    y,
    zIndex,
    texture: placeholder,
    placeholder,
    frame,
    anchor,
    tint: 0xffffff,
    alpha: 1,
    kind: 'entity',
    id,
    entityKind,
  };
}

const ZOOM = 2;
/** A villager art frame (48 px walk frame) with its foot pivot, at tile (tx, ty) drawn at (x, y). */
const villager = (tx: number, ty: number, x: number, y: number, z = 100): DrawCommand =>
  cmd('villager', tx, ty, x, y, 'villager/adult', [-8, 25], { x: 240, y: 96, w: 48, h: 48 }, z);
/** Screen position of tile (tx, ty) for a camera that puts tile (0, 0) at (ox, oy), zoom 2. */
const at = (tx: number, ty: number, ox = 0, oy = 0): [number, number] => [
  ox + (tx - ty) * 32 * ZOOM,
  oy + (tx + ty) * 16 * ZOOM,
];

describe('fadeOccluders: only what really hides the watched villager fades', () => {
  it('keeps solid the 1x1 tanner beside Alden (day 495): it only touches his column', () => {
    const alden = villager(121, 136, 576, 368);
    const tanner = cmd('building', 122, 136, 640, 400, 'building/tanner/built', [0, 43], null, 200);
    const commands = [alden, tanner];
    fadeOccluders(commands, { tx: 121, ty: 136 }, ZOOM);
    expect(tanner.alpha).toBe(1);
  });

  it('keeps solid the houses in front of the followed villager (day 200) that do not reach its body', () => {
    const v = cmd('villager', 121, 129, 576, 368, 'villager/adult', [2, 37], { x: 68, y: 68, w: 68, h: 68 }, 100);
    // Back corner two columns right and three rows down: its roof stays below the villager.
    const near = cmd('building', 123, 130, 640, 464, 'building/woodenHouse/built', [28, 70], null, 200);
    // Three rows in front and to the left: its placeholder-sized rect reached the villager.
    const far = cmd('building', 122, 132, 448, 496, 'building/woodenHouse/built', [28, 70], null, 201);
    fadeOccluders([v, near, far], { tx: 121, ty: 129 }, ZOOM);
    expect(near.alpha).toBe(1);
    expect(far.alpha).toBe(1);
  });

  it('fades a house whose walls stand right in front of the villager, but only partly', () => {
    // The villager stands one row behind the house's back corner, on its column:
    // the 70 px tall house hides its whole body.
    const [vx, vy] = at(9, 9);
    const [hx, hy] = at(10, 10);
    const v = villager(9, 9, vx, vy);
    const house = cmd('building', 10, 10, hx, hy, 'building/woodenHouse/built', [28, 70], null, 200);
    fadeOccluders([v, house], { tx: 9, ty: 9 }, ZOOM);
    expect(house.alpha).toBeLessThan(1);
    // Smaller fade: the house still reads as a house, not a ghost.
    expect(house.alpha).toBeGreaterThanOrEqual(0.5);
    expect(house.alpha).toBe(SEE_THROUGH_ALPHA);
  });

  it('fades the house for a villager working inside its footprint', () => {
    const [vx, vy] = at(11, 10);
    const [hx, hy] = at(10, 10);
    const v = villager(11, 10, vx, vy);
    const house = cmd('building', 10, 10, hx, hy, 'building/woodenHouse/built', [28, 70], null, 200);
    fadeOccluders([v, house], { tx: 11, ty: 10 }, ZOOM);
    expect(house.alpha).toBe(SEE_THROUGH_ALPHA);
  });

  it('keeps a house solid when the villager is beside its side corner, not behind it', () => {
    // Villager level with the house's left corner, one tile further left.
    const [vx, vy] = at(9, 12);
    const [hx, hy] = at(10, 10);
    const v = villager(9, 12, vx, vy);
    const house = cmd('building', 10, 10, hx, hy, 'building/woodenHouse/built', [28, 70], null, 300);
    fadeOccluders([v, house], { tx: 9, ty: 12 }, ZOOM);
    expect(house.alpha).toBe(1);
  });

  it('keeps solid a house that is drawn before (behind) the villager', () => {
    const [vx, vy] = at(9, 9);
    const [hx, hy] = at(10, 10);
    const v = villager(9, 9, vx, vy, 300);
    const house = cmd('building', 10, 10, hx, hy, 'building/woodenHouse/built', [28, 70], null, 200);
    fadeOccluders([house, v], { tx: 9, ty: 9 }, ZOOM);
    expect(house.alpha).toBe(1);
  });

  it('fades a tall tree straight in front, keeps one off to the side solid', () => {
    const [vx, vy] = at(9, 9);
    const v = villager(9, 9, vx, vy);
    const [ax, ay] = at(10, 10);
    const [bx, by] = at(11, 9);
    // An ancient pine: frame 64x96, foot 8 px above the frame bottom.
    const front = cmd('tree', 10, 10, ax, ay, 'tree/ancient/Summer', [0, 72], { x: 0, y: 0, w: 64, h: 96 }, 200);
    const side = cmd('tree', 11, 9, bx, by, 'tree/ancient/Summer', [0, 72], { x: 0, y: 0, w: 64, h: 96 }, 201);
    fadeOccluders([v, front, side], { tx: 9, ty: 9 }, ZOOM);
    expect(front.alpha).toBe(SEE_THROUGH_ALPHA);
    expect(side.alpha).toBe(1);
  });

  it('does nothing with no selection or no villager on the selected tile', () => {
    const [vx, vy] = at(9, 9);
    const [hx, hy] = at(10, 10);
    const house = cmd('building', 10, 10, hx, hy, 'building/woodenHouse/built', [28, 70], null, 200);
    fadeOccluders([villager(9, 9, vx, vy), house], null, ZOOM);
    fadeOccluders([villager(9, 9, vx, vy), house], { tx: 3, ty: 3 }, ZOOM);
    expect(house.alpha).toBe(1);
  });
});
