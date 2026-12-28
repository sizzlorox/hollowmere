import { describe, it, expect } from 'vitest';
import { computeVisibleFrame, type DrawCommand, type PlaceEntity } from '../../src/renderer/frame.js';
import { selectionMarker, type MarkedSelection } from '../../src/renderer/systems/selection.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import type { Tile, World } from '../../src/sim/worldgen.js';

const W = 960;
const H = 640;
const CENTRE = 32;
const SEASON = 'Summer';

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

function villager(id: number, tx: number, ty: number): PlaceEntity {
  return { id, kind: 'villager', tx, ty, season: SEASON, direction: 0, action: 'idle' };
}
function deer(id: number, tx: number, ty: number): PlaceEntity {
  return { id: 200000 + id, kind: 'animal', tx, ty, season: SEASON, direction: 0, action: 'feed', species: 'deer' };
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
    buildingType: 'woodenHouse',
    stage: 'active', // 2x2 footprint
  };
}
function tree(tx: number, ty: number): PlaceEntity {
  return { id: ty * 65536 + tx, kind: 'tree', tx, ty, season: SEASON, direction: 0, action: '', stage: 'mature' };
}

const pick = (kind: string, id: number | null, x: number | null = null, y: number | null = null): MarkedSelection => ({
  kind,
  id,
  x,
  y,
});

/** Screen centre of tile (tx, ty)'s drawn diamond. */
function tileCentre(commands: DrawCommand[], tx: number, ty: number, zoom: number): { x: number; y: number } {
  const floor = commands.find((c) => c.kind === 'floor' && c.tx === tx && c.ty === ty)!;
  return { x: floor.x + HALF_TW * zoom, y: floor.y + HALF_TH * zoom };
}

describe.each([1, 2, 3])('selectionMarker at zoom %i', (zoom) => {
  const town = [
    house(0, 28, 28),
    villager(0, 30, 33),
    villager(1, 33, 30),
    deer(5, 35, 35),
    deer(6, 36, 34),
    tree(26, 34),
  ];
  const commands = frame(town, zoom);

  it('rings the selected villager at its feet, not another villager', () => {
    for (const [id, tx, ty] of [
      [0, 30, 33],
      [1, 33, 30],
    ] as const) {
      const m = selectionMarker(pick('villager', id), commands, town, zoom)!;
      expect(m).not.toBeNull();
      expect({ x: m.x, y: m.y }).toEqual(tileCentre(commands, tx, ty, zoom));
      // Behind the villager sprite (the ring is on the ground under it) ...
      const sprite = commands.find((c) => c.entityKind === 'villager' && c.id === id)!;
      expect(m.zIndex).toBeLessThan(sprite.zIndex);
      // ... in front of the floor, with a pointer above the head.
      expect(m.zIndex).toBeGreaterThan(Math.max(...commands.filter((c) => c.kind === 'floor').map((c) => c.zIndex)));
      expect(m.pointer).not.toBeNull();
      expect(m.pointer!.x).toBe(m.x);
      expect(m.pointer!.y).toBeLessThan(sprite.y - sprite.anchor[1] * zoom);
      expect(m.rx).toBeGreaterThan(0);
    }
  });

  it('rings an individual animal by its ecology id', () => {
    const m = selectionMarker(pick('animal', 6), commands, town, zoom)!;
    expect({ x: m.x, y: m.y }).toEqual(tileCentre(commands, 36, 34, zoom));
  });

  it('rings a building around the middle of its whole footprint', () => {
    const m = selectionMarker(pick('building', 0), commands, town, zoom)!;
    const a = tileCentre(commands, 28, 28, zoom);
    const b = tileCentre(commands, 29, 29, zoom);
    expect({ x: m.x, y: m.y }).toEqual({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const unit = selectionMarker(pick('villager', 0), commands, town, zoom)!;
    expect(m.rx).toBeGreaterThan(unit.rx);
  });

  it('rings a selected tree and a bare tile by their tile', () => {
    const t = selectionMarker(pick('tree', null, 26, 34), commands, town, zoom)!;
    expect({ x: t.x, y: t.y }).toEqual(tileCentre(commands, 26, 34, zoom));
    expect(t.pointer).not.toBeNull();
    const tile = selectionMarker(pick('tile', null, 31, 31), commands, town, zoom)!;
    expect({ x: tile.x, y: tile.y }).toEqual(tileCentre(commands, 31, 31, zoom));
    expect(tile.pointer).toBeNull();
  });

  it('draws nothing with no selection or a selection that is not on screen', () => {
    expect(selectionMarker(pick('none', null), commands, town, zoom)).toBeNull();
    expect(selectionMarker(pick('villager', 7), commands, town, zoom)).toBeNull();
    expect(selectionMarker(pick('tile', null, 9999, 9999), commands, town, zoom)).toBeNull();
  });
});
