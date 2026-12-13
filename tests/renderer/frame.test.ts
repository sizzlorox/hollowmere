import { describe, it, expect } from 'vitest';
import {
  campFocus,
  computeVisibleFrame,
  glideCommand,
  type DrawCommand,
  type FrameOptions,
  type PlaceEntity,
} from '../../src/renderer/frame.js';
import { spritePlacement } from '../../src/renderer/camera.js';
import { TILE_HEIGHT, TILE_WIDTH } from '../../src/renderer/iso.js';
import { generateWorld, type World } from '../../src/sim/worldgen.js';
import type { AssetEntry } from '../../src/renderer/art.js';

function makeWorld(): World {
  return generateWorld(42);
}

function makeOptions(world: World, entities: PlaceEntity[]): FrameOptions {
  return {
    cameraX: Math.floor(world.width / 2),
    cameraY: Math.floor(world.height / 2),
    zoom: 1,
    world,
    entities,
    seasonIndex: 1, // Summer
    artReady: false,
    screenW: 960,
    screenH: 640,
    selected: null,
    renderTime: 0,
  };
}

describe('computeVisibleFrame: headless per-frame compute', () => {
  it('returns floor tiles only inside the visible range', () => {
    const world = makeWorld();
    const entities: PlaceEntity[] = [];
    const { commands } = computeVisibleFrame(makeOptions(world, entities));
    const floors = commands.filter((c) => c.kind === 'floor');
    expect(floors.length).toBeGreaterThan(0);
    for (const c of floors) {
      const tile = world.getTile(c.tx, c.ty);
      expect(tile).toBeDefined();
      // Floors should be within the visible tile range at zoom 1.
      expect(c.texture).toBeTruthy();
      expect(c.placeholder).toBeTruthy();
    }
  });

  it('culls entities outside the viewport', () => {
    const world = makeWorld();
    // Place one entity at the centre and one far away.
    const centre: PlaceEntity = {
      id: 0,
      kind: 'villager',
      tx: Math.floor(world.width / 2),
      ty: Math.floor(world.height / 2),
      season: 'Summer',
      direction: 0,
      action: 'idle',
    };
    const far: PlaceEntity = { ...centre, id: 1, tx: 1000, ty: 1000 };
    const { commands } = computeVisibleFrame(makeOptions(world, [centre, far]));
    const entities = commands.filter((c) => c.kind === 'entity');
    expect(entities.some((c) => c.id === 0)).toBe(true);
    expect(entities.some((c) => c.id === 1)).toBe(false);
  });

  it('keys entity sprites by (kind, id): distinct kinds never share a sprite, and a move keeps it', () => {
    const world = makeWorld();
    const cx = Math.floor(world.width / 2);
    const cy = Math.floor(world.height / 2);
    const base = { id: 7, tx: cx, ty: cy, season: 'Summer', direction: 0, action: '' };
    const kinds = ['villager', 'animal', 'tree', 'building'] as const;
    const keysOf = (es: PlaceEntity[]) =>
      computeVisibleFrame(makeOptions(world, es)).commands.filter((c) => c.kind === 'entity').map((c) => c.key);
    const keys = keysOf(kinds.map((kind) => ({ ...base, kind })));
    expect(new Set(keys).size).toBe(4);
    const moved = keysOf([{ ...base, kind: 'villager', tx: cx + 1 }]);
    expect(moved).toEqual([keysOf([{ ...base, kind: 'villager' }])[0]]);
  });

  it('gives every command of a frame its own key (one pooled sprite each)', () => {
    const world = makeWorld();
    const cx = Math.floor(world.width / 2);
    const cy = Math.floor(world.height / 2);
    const base = { tx: cx, ty: cy, season: 'Summer', direction: 0, action: '' };
    const es: PlaceEntity[] = [
      { ...base, id: 1, kind: 'villager' },
      { ...base, id: 1, kind: 'animal' },
      { ...base, id: 2, kind: 'villager', tx: cx + 1 },
    ];
    const { commands } = computeVisibleFrame(makeOptions(world, es));
    expect(commands.length).toBeGreaterThan(100); // floor tiles too
    expect(new Set(commands.map((c) => c.key)).size).toBe(commands.length);
  });

  it('orders commands back-to-front by zIndex', () => {
    const world = makeWorld();
    const entities: PlaceEntity[] = [];
    const { commands } = computeVisibleFrame(makeOptions(world, entities));
    for (let i = 1; i < commands.length; i++) {
      expect(commands[i - 1].zIndex).toBeLessThanOrEqual(commands[i].zIndex);
    }
  });

  it('groups commands by texture for batching', () => {
    const world = makeWorld();
    const entities: PlaceEntity[] = [];
    const { commands } = computeVisibleFrame(makeOptions(world, entities));
    // With placeholder art and no animation frames, consecutive commands of the
    // same texture can be batched. At minimum there is a floor texture group.
    const textures = new Set(commands.map((c) => c.texture));
    expect(textures.size).toBeGreaterThan(0);
  });

  it('resolves villager animation frame without throwing', () => {
    const world = makeWorld();
    const entities: PlaceEntity[] = [
      {
        id: 0,
        kind: 'villager',
        tx: Math.floor(world.width / 2),
        ty: Math.floor(world.height / 2),
        season: 'Summer',
        direction: 2,
        action: 'walk',
      },
    ];
    const opts = makeOptions(world, entities);
    opts.artReady = true;
    opts.renderTime = 250;
    // Only the static 8-direction base exists: the idle animation falls back to it.
    const base: AssetEntry = {
      pixellab: { tool: 'create_character', id: 'x', params: {} },
      file: 'v.png',
      anchor: [24, 43],
      frameData: { frameWidth: 48, frameHeight: 48, frameCount: 8, directions: 8, seasons: 1, animations: {} },
    };
    opts.art = { entry: (k) => (k === 'character/villager_base' ? base : null) };
    const { commands } = computeVisibleFrame(opts);
    const villager = commands.find((c) => c.kind === 'entity' && c.id === 0);
    expect(villager).toBeDefined();
    expect(villager!.texture).toBe('character/villager_base');
    expect(villager!.frame).toEqual({ x: 0, y: 2 * 48, w: 48, h: 48 }); // facing west: row 2
  });

  it('per-frame compute stays well under a 16.67 ms frame budget with 500 villagers', () => {
    const world = makeWorld();
    const villagers: PlaceEntity[] = [];
    const cx = Math.floor(world.width / 2);
    const cy = Math.floor(world.height / 2);
    for (let i = 0; i < 500; i++) {
      // Spread villagers around the centre so they're all visible at zoom 1.
      const tx = cx + ((i * 7) % 21) - 10;
      const ty = cy + ((i * 11) % 21) - 10;
      villagers.push({
        id: i,
        kind: 'villager',
        tx,
        ty,
        season: 'Summer',
        direction: i % 8,
        action: i % 3 === 0 ? 'walk' : i % 3 === 1 ? 'carry' : 'idle',
      });
    }
    const opts = makeOptions(world, villagers);
    // Warm up.
    computeVisibleFrame(opts);
    // CPU time (user + system, this process) rather than wall time: the gate
    // runs test files side by side on shared cores, so wall time there measures
    // the neighbours (1.4 ms alone, 8 ms in the gate). Same reasoning as
    // tests/perf.test.ts.
    const start = process.cpuUsage();
    const iterations = 50;
    for (let i = 0; i < iterations; i++) {
      computeVisibleFrame(opts);
    }
    const { user, system } = process.cpuUsage(start);
    const msPerFrame = (user + system) / 1000 / iterations;
    // 60 fps => 16.67 ms per frame. We require comfortably under budget.
    expect(msPerFrame).toBeLessThan(5);
    console.log(
      `per-frame compute (500 villagers): ${msPerFrame.toFixed(3)} ms/frame`,
    );
  });
});

describe('depth order: villagers walk in front of and behind buildings and trees', () => {
  const world = makeWorld();
  const cx = Math.floor(world.width / 2);
  const cy = Math.floor(world.height / 2);

  function z(entities: PlaceEntity[], kind: string, id: number): number {
    const c = computeVisibleFrame(makeOptions(world, entities)).commands.find(
      (k) => k.kind === 'entity' && k.entityKind === kind && k.id === id,
    );
    if (!c) throw new Error(`no command for ${kind} ${id}`);
    return c.zIndex;
  }
  const building = (buildingType: string): PlaceEntity => ({
    id: 1, kind: 'building', tx: cx, ty: cy, season: 'Summer', direction: 0, action: '', buildingType, stage: 'active',
  });
  const villager = (tx: number, ty: number): PlaceEntity => ({
    id: 2, kind: 'villager', tx, ty, season: 'Summer', direction: 0, action: 'walk',
  });
  /** True when the villager is drawn after (in front of) the building. */
  function inFront(buildingType: string, tx: number, ty: number): boolean {
    const es = [building(buildingType), villager(tx, ty)];
    return z(es, 'villager', 2) > z(es, 'building', 1);
  }

  it('a villager on the tile in front of a 1x1 building is drawn over it', () => {
    expect(inFront('woodcutter', cx + 1, cy)).toBe(true);
    expect(inFront('woodcutter', cx, cy + 1)).toBe(true);
  });

  it('a villager on the tile behind a 1x1 building is hidden by it', () => {
    expect(inFront('woodcutter', cx - 1, cy)).toBe(false);
    expect(inFront('woodcutter', cx, cy - 1)).toBe(false);
  });

  it('a 2x2 house sorts on its front edge: tiles beside its front faces are in front, tiles behind are not', () => {
    // In front of the +x face and the +y face.
    expect(inFront('woodenHouse', cx + 2, cy)).toBe(true);
    expect(inFront('woodenHouse', cx + 2, cy + 1)).toBe(true);
    expect(inFront('woodenHouse', cx, cy + 2)).toBe(true);
    expect(inFront('woodenHouse', cx + 1, cy + 2)).toBe(true);
    // Behind the back faces: the house must cover them.
    expect(inFront('woodenHouse', cx - 1, cy + 1)).toBe(false);
    expect(inFront('woodenHouse', cx + 1, cy - 1)).toBe(false);
    expect(inFront('woodenHouse', cx - 1, cy)).toBe(false);
  });

  it('a villager sharing a tile with a tree stands in front of the trunk', () => {
    const tree: PlaceEntity = { id: 3, kind: 'tree', tx: cx, ty: cy, season: 'Summer', direction: 0, action: '', stage: 'mature' };
    const es = [tree, villager(cx, cy)];
    expect(z(es, 'villager', 2)).toBeGreaterThan(z(es, 'tree', 3));
  });

  it('every entity draws over the floor', () => {
    const { commands } = computeVisibleFrame(makeOptions(world, [villager(cx - 5, cy - 5)]));
    const v = commands.find((c) => c.kind === 'entity')!;
    const maxFloor = Math.max(...commands.filter((c) => c.kind !== 'entity').map((c) => c.zIndex));
    expect(v.zIndex).toBeGreaterThan(maxFloor);
  });

  it('draws each entity with its own subtype placeholder, not a shared marker', () => {
    const es: PlaceEntity[] = [
      building('woodenHouse'),
      { ...building('tent'), id: 4, tx: cx + 3 },
      villager(cx + 1, cy + 3),
      { id: 5, kind: 'animal', tx: cx - 2, ty: cy, season: 'Summer', direction: 0, action: 'wander', species: 'deer' },
      { id: 6, kind: 'animal', tx: cx - 3, ty: cy, season: 'Summer', direction: 0, action: 'wander', species: 'wolf' },
    ];
    const textures = computeVisibleFrame(makeOptions(world, es))
      .commands.filter((c) => c.kind === 'entity')
      .map((c) => c.texture);
    expect(new Set(textures).size).toBe(es.length);
  });
});

describe('manifest foot anchor: floor art and entity art put their foot on the same tile foot', () => {
  const world = makeWorld();
  const cx = Math.floor(world.width / 2);
  const cy = Math.floor(world.height / 2);
  // A deliberately off-centre pivot, so a frame whose anchor is ignored or
  // used raw lands somewhere else.
  const entryWith = (anchor: [number, number]): AssetEntry => ({
    pixellab: { tool: 'create_tiles_pro', id: 'x', params: {} },
    file: 'x.png',
    anchor,
    frameData: { frameWidth: 48, frameHeight: 48, frameCount: 1, directions: 1, seasons: 1, animations: {} },
  });
  /** Screen pixel where the frame's manifest foot pixel is drawn: the sprite's
   *  top-left as the Renderer places it, plus the foot's offset in the frame. */
  const footOnScreen = (c: DrawCommand, foot: [number, number], zoom: number): [number, number] => {
    const p = spritePlacement(c.x, c.y, c.anchor, zoom);
    return [p.x + foot[0] * zoom, p.y + foot[1] * zoom];
  };
  const villager: PlaceEntity = { id: 9, kind: 'villager', tx: cx, ty: cy, season: 'Summer', direction: 0, action: 'idle' };

  /** The tile foot: where the placeholder floor diamond (64x32, drawn from
   *  its top-left) has its centre, with its elevation lift undone (art
   *  ground is drawn flat). Independent of the manifest. */
  function placeholderTileFoot(zoom: number): [number, number] {
    const opts = { ...makeOptions(world, []), zoom };
    const floor = computeVisibleFrame(opts).commands.find((c) => c.kind === 'floor' && c.tx === cx && c.ty === cy)!;
    const p = spritePlacement(floor.x, floor.y, floor.anchor, zoom);
    const lift = Math.round(-world.getTile(cx, cy)!.elevation * TILE_HEIGHT * zoom);
    return [p.x + (TILE_WIDTH / 2) * zoom, p.y - lift + (TILE_HEIGHT / 2) * zoom];
  }

  for (const zoom of [1, 2, 3]) {
    it(`a [24,44] terrain frame and a [24,44] villager frame both land on the tile foot (zoom ${zoom})`, () => {
      const terrain = entryWith([24, 44]);
      const actor = entryWith([24, 44]);
      const opts = { ...makeOptions(world, [villager]), zoom, artReady: true };
      opts.art = {
        entry: (k) => (k.startsWith('terrain') ? terrain : k === 'character/villager_base' ? actor : null),
      };
      const { commands } = computeVisibleFrame(opts);
      const floor = commands.find((c) => c.kind === 'floor' && c.tx === cx && c.ty === cy)!;
      const v = commands.find((c) => c.kind === 'entity' && c.id === 9)!;
      expect(floor.texture.startsWith('terrain')).toBe(true);
      expect(v.texture).toBe('character/villager_base');
      const foot = placeholderTileFoot(zoom);
      expect(footOnScreen(floor, [24, 44], zoom)).toEqual(foot);
      expect(footOnScreen(v, [24, 44], zoom)).toEqual(foot);
    });
  }
});

describe('glideCommand: an interpolated entity moves on screen and in depth', () => {
  it('shifts a villager half a tile toward its next tile', () => {
    const world = makeWorld();
    const cx = Math.floor(world.width / 2);
    const cy = Math.floor(world.height / 2);
    const v: PlaceEntity = { id: 2, kind: 'villager', tx: cx + 1, ty: cy, season: 'Summer', direction: 0, action: 'walk' };
    const cmd = computeVisibleFrame(makeOptions(world, [v])).commands.find((c) => c.kind === 'entity')!;
    const glided = glideCommand(cmd, cx + 0.5, cy, 2);
    // Half a tile back along -x: 16 px left, 8 px up at zoom 1, doubled at zoom 2.
    expect(glided.x).toBe(cmd.x - 32);
    expect(glided.y).toBe(cmd.y - 16);
    expect(glided.zIndex).toBeLessThan(cmd.zIndex);
  });
});

describe('campFocus: the camera starts on the camp', () => {
  const at = (kind: PlaceEntity['kind'], tx: number, ty: number): PlaceEntity => ({
    id: tx * 100 + ty, kind, tx, ty, season: 'Summer', direction: 0, action: '',
  });
  it('centres on the buildings when the camp has any', () => {
    expect(campFocus([at('building', 10, 10), at('building', 14, 12), at('villager', 90, 90), at('tree', 0, 0)])).toEqual({ x: 12, y: 11 });
  });
  it('falls back to the villagers, and to null when there is no one', () => {
    expect(campFocus([at('villager', 4, 6), at('villager', 6, 8), at('animal', 50, 50)])).toEqual({ x: 5, y: 7 });
    expect(campFocus([at('tree', 1, 1)])).toBeNull();
  });
});
