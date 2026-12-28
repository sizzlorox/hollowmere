import { describe, it, expect } from 'vitest';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import { computeVisibleFrame, type DrawCommand, type PlaceEntity } from '../../src/renderer/frame.js';
import { ClickToInspectSystem, pickAt, type InspectUI } from '../../src/renderer/inspect.js';
import { buildEntities, type SimRenderState } from '../../src/renderer/sim-feed.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import type { Tile, World } from '../../src/sim/worldgen.js';

const W = 960;
const H = 640;
const CENTRE = 32;

/** A flat 64x64 grass world: elevation 0 everywhere, so the screen geometry
 *  of every tile is exactly the isometric diamond. */
function flatWorld(): World {
  const size = 64;
  const tiles: Tile[] = [];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      tiles.push({
        x,
        y,
        elevation: 0,
        terrain: 'grass',
        river: false,
        lake: false,
        fertility: 0.5,
        moisture: 0.5,
        forestDensity: 0,
        forestAge: 0,
        deposit: 'none',
        meadow: false,
        wildFood: false,
      });
    }
  }
  return {
    seed: 1,
    width: size,
    height: size,
    tiles,
    getTile: (x, y) => (x >= 0 && y >= 0 && x < size && y < size ? tiles[y * size + x] : undefined),
  };
}

/** The draw commands the renderer would draw this frame, in draw order. */
function frame(entities: PlaceEntity[], zoom: number): DrawCommand[] {
  return computeVisibleFrame({
    cameraX: CENTRE,
    cameraY: CENTRE,
    zoom,
    world: flatWorld(),
    entities,
    seasonIndex: 1,
    artReady: false,
    screenW: W,
    screenH: H,
    selected: null,
    renderTime: 0,
  }).commands;
}

/** Screen pixel at the centre of the drawn diamond of tile (tx, ty). */
function tileCentre(commands: DrawCommand[], tx: number, ty: number, zoom: number): { x: number; y: number } {
  const floor = commands.find((c) => c.kind === 'floor' && c.tx === tx && c.ty === ty);
  if (!floor) throw new Error(`tile ${tx},${ty} not on screen`);
  return { x: floor.x + HALF_TW * zoom, y: floor.y + HALF_TH * zoom };
}

const SEASON = 'Summer';
function villager(id: number, tx: number, ty: number): PlaceEntity {
  return { id, kind: 'villager', tx, ty, season: SEASON, direction: 0, action: 'idle' };
}
function house(index: number, tx: number, ty: number): PlaceEntity {
  return {
    id: 100000 + index,
    kind: 'building',
    tx,
    ty,
    season: SEASON,
    direction: 0,
    action: '',
    buildingType: 'woodenHouse', // 2x2 footprint in data/sim.json
    stage: 'active',
  };
}
function tree(tx: number, ty: number): PlaceEntity {
  return { id: ty * 65536 + tx, kind: 'tree', tx, ty, season: SEASON, direction: 0, action: '', stage: 'mature' };
}
function deer(id: number, tx: number, ty: number): PlaceEntity {
  return { id: 200000 + id, kind: 'animal', tx, ty, season: SEASON, direction: 0, action: 'feed', species: 'deer' };
}

type Call = [string, ...number[]];
function fakeUI(): InspectUI & { calls: Call[] } {
  const calls: Call[] = [];
  return {
    calls,
    selectVillager: (id) => calls.push(['villager', id]),
    selectAnimal: (id) => calls.push(['animal', id]),
    selectBuilding: (id) => calls.push(['building', id]),
    selectTree: (x, y) => calls.push(['tree', x, y]),
    selectTile: (x, y) => calls.push(['tile', x, y]),
  };
}

function fakeCtx(entities: PlaceEntity[], zoom: number): RendererContext {
  return {
    app: { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: W, height: H }) } },
    camera: { state: { x: CENTRE, y: CENTRE, zoom } },
    entities,
    selected: null,
    follow: false,
  } as unknown as RendererContext;
}

/** Run one frame through the system, then click at (x, y). */
function click(entities: PlaceEntity[], zoom: number, at: (commands: DrawCommand[]) => { x: number; y: number }) {
  const ui = fakeUI();
  const system = new ClickToInspectSystem(ui);
  const ctx = fakeCtx(entities, zoom);
  const commands = frame(entities, zoom);
  system.onFrame(ctx, commands);
  const p = at(commands);
  system.onInput(ctx, { type: 'pointerdown', clientX: p.x, clientY: p.y } as PointerEvent);
  const claimed = system.onInput(ctx, { type: 'pointerup', clientX: p.x, clientY: p.y } as PointerEvent);
  return { ui, ctx, claimed };
}

describe.each([1, 2, 3])('click-to-inspect at zoom %i', (zoom) => {
  it('picks the villager standing in front of a building where their sprites overlap', () => {
    // House on (30..31, 30..31); the villager stands one tile past its front
    // corner, so their head is drawn over the house's front wall.
    const entities = [house(4, 30, 30), villager(7, 32, 32)];
    const commands = frame(entities, zoom);
    const foot = tileCentre(commands, 32, 32, zoom);
    // The adult placeholder is 20 px tall; its head is 18 px above the foot,
    // 2 px above the house's bottom corner (16 px above the foot).
    const head = { x: foot.x, y: foot.y - 18 * zoom };

    // Not a trivial pass: without the villager the same pixel is the house.
    const behind = pickAt(
      commands.filter((c) => c.entityKind !== 'villager'),
      head.x,
      head.y,
      zoom,
    );
    expect(behind?.entityKind).toBe('building');
    expect(pickAt(commands, head.x, head.y, zoom)?.entityKind).toBe('villager');

    const { ui, ctx, claimed } = click(entities, zoom, () => head);
    expect(claimed).toBe(true);
    expect(ui.calls).toEqual([['villager', 7]]);
    expect(ctx.selected).toEqual({ tx: 32, ty: 32, kind: 'villager' });
  });

  it('picks the tree on a tree tile, not the ground under it', () => {
    const entities = [tree(28, 33)];
    const { ui } = click(entities, zoom, (c) => tileCentre(c, 28, 33, zoom));
    expect(ui.calls).toEqual([['tree', 28, 33]]);
  });

  it('picks a multi-tile building from any tile of its footprint', () => {
    const entities = [house(4, 30, 30)];
    for (const [tx, ty] of [
      [30, 30],
      [31, 30],
      [30, 31],
      [31, 31],
    ]) {
      const { ui, ctx } = click(entities, zoom, (c) => tileCentre(c, tx, ty, zoom));
      expect(ui.calls, `footprint tile ${tx},${ty}`).toEqual([['building', 4]]);
      expect(ctx.selected).toEqual({ tx: 30, ty: 30, kind: 'building' });
    }
    // The tile just outside the footprint's front corner is ground.
    const { ui } = click(entities, zoom, (c) => tileCentre(c, 33, 33, zoom));
    expect(ui.calls).toEqual([['tile', 33, 33]]);
  });

  it('selects the individual animal in front, not the herd', () => {
    // Two deer of one herd on neighbouring tiles: each click selects that deer.
    const entities = [deer(11, 31, 31), deer(12, 32, 32)];
    const { ui: front } = click(entities, zoom, (c) => tileCentre(c, 32, 32, zoom));
    expect(front.calls).toEqual([['animal', 12]]);
    const { ui: back } = click(entities, zoom, (c) => tileCentre(c, 31, 31, zoom));
    expect(back.calls).toEqual([['animal', 11]]);
  });

  it('selects the bare tile under the cursor when no entity is there', () => {
    const { ui, ctx } = click([], zoom, (c) => tileCentre(c, 34, 29, zoom));
    expect(ui.calls).toEqual([['tile', 34, 29]]);
    expect(ctx.selected).toEqual({ tx: 34, ty: 29, kind: 'tile' });
  });
});

describe('click-to-inspect: drags and ids', () => {
  it('ignores a drag (the input system pans instead)', () => {
    const ui = fakeUI();
    const system = new ClickToInspectSystem(ui);
    const ctx = fakeCtx([], 1);
    system.onFrame(ctx, frame([], 1));
    system.onInput(ctx, { type: 'pointerdown', clientX: 100, clientY: 100 } as PointerEvent);
    const claimed = system.onInput(ctx, { type: 'pointerup', clientX: 140, clientY: 100 } as PointerEvent);
    expect(claimed).toBe(false);
    expect(ui.calls).toEqual([]);
  });

  it('a streamed animal round-trips: rendered with the offset id, selected by its ecology id', () => {
    const state: SimRenderState = {
      fires: [],
      fields: [],
      wind: { dx: 0, dy: 0 },
      tickCount: 0,
      season: 1,
      year: 0,
      month: 0,
      dayOfMonth: 0,
      timeOfDay: 0,
      population: 1,
      food: 10,
      climate: { sunrise: 360, sunset: 1080, temperature: 10, precipitation: 0, snowCover: 0 },
      villagers: [],
      buildings: [],
      animals: [{ id: 42, species: 'deer', x: 33, y: 31, state: 'feed', direction: 2 }],
      trees: { full: true, tiles: [] },
    };
    const entities = buildEntities(state, 'Summer');
    const { ui } = click(entities, 1, (c) => tileCentre(c, 33, 31, 1));
    expect(ui.calls).toEqual([['animal', 42]]);
  });
});
