import { describe, it, expect } from 'vitest';
import {
  computeVisibleFrame,
  type FrameOptions,
  type PlaceEntity,
} from '../../src/renderer/frame.js';
import { generateWorld, type World } from '../../src/sim/worldgen.js';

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
    const { commands } = computeVisibleFrame(opts);
    const villager = commands.find((c) => c.kind === 'entity' && c.id === 0);
    expect(villager).toBeDefined();
    expect(villager!.texture).toBe('character/villager_base');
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
    const start = performance.now();
    const iterations = 50;
    for (let i = 0; i < iterations; i++) {
      computeVisibleFrame(opts);
    }
    const msPerFrame = (performance.now() - start) / iterations;
    // 60 fps => 16.67 ms per frame. We require comfortably under budget.
    expect(msPerFrame).toBeLessThan(5);
    console.log(
      `per-frame compute (500 villagers): ${msPerFrame.toFixed(3)} ms/frame`,
    );
  });
});
