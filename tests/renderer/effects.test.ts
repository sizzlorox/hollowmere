import { describe, it, expect } from 'vitest';
import * as PIXI from 'pixi.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import {
  EffectsSystem,
  chimneyEmitters,
  fireEmitters,
  flameShapes,
  SmokeField,
  smokeView,
  MAX_SMOKE_PUFFS,
  windToScreen,
  fireSprites,
  smokeSprites,
  FIRE_ART,
  SMOKE_ART,
  carriedGoods,
  workBars,
} from '../../src/renderer/systems/effects.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { ArtManifest as RealArtManifest, type Manifest } from '../../src/renderer/art.js';
import { bundledManifestFragments } from '../../src/renderer/manifest-fragments.js';
import { buildEntities, BUILDING_ENTITY_ID_OFFSET, type SimRenderState } from '../../src/renderer/sim-feed.js';
import { computeVisibleFrame, type DrawCommand } from '../../src/renderer/frame.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import type { RenderBuilding } from '../../src/worker/render-state.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import type { ArtManifest } from '../../src/renderer/art.js';

const world = generateWorld(42);
const CAMERA = { x: 100, y: 100 };
const ZOOM = 2;

/** Mild weather (above the 10 C comfort line) unless a test says otherwise:
 *  then only a burning hearth (a firewood day) smokes. */
function state(partial: Partial<SimRenderState>): SimRenderState {
  return {
    tickCount: 0,
    season: 3,
    year: 0,
    month: 9,
    dayOfMonth: 0,
    timeOfDay: 600,
    population: 8,
    food: 0,
    climate: weather(15),
    villagers: [],
    buildings: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 1, dy: -1 },
    ...partial,
  };
}

/** Climate at `temperature` C on an equinox-like dry day. */
function weather(temperature: number): SimRenderState['climate'] {
  return { sunrise: 360, sunset: 1080, temperature, precipitation: 0, snowCover: 0 };
}

function house(
  id: number,
  x: number,
  y: number,
  hearth: boolean,
  burning = false,
  stage = 'active',
  typeId = 'woodenHouse',
): RenderBuilding {
  return {
    id,
    typeId,
    x,
    y,
    stage,
    hearth,
    burning,
    footprint: [
      { dx: 0, dy: 0 },
      { dx: 1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 1, dy: 1 },
    ],
  };
}

/** The draw commands the renderer would produce for `s` (placeholder art). */
function commandsFor(s: SimRenderState): DrawCommand[] {
  return computeVisibleFrame({
    cameraX: CAMERA.x,
    cameraY: CAMERA.y,
    zoom: ZOOM,
    world,
    entities: buildEntities(s, 'Winter'),
    seasonIndex: 3,
    artReady: false,
    screenW: 1280,
    screenH: 720,
    selected: null,
    renderTime: 0,
  }).commands;
}

function buildingCommand(commands: DrawCommand[], index: number): DrawCommand {
  return commands.find((c) => c.entityKind === 'building' && c.id === BUILDING_ENTITY_ID_OFFSET + index)!;
}

/** Run a smoke field for `seconds` at 60 fps. */
function run(field: SmokeField, s: SimRenderState, seconds: number, art: ArtManifest | null = null): void {
  const commands = commandsFor(s);
  const emitters = chimneyEmitters(s, commands, ZOOM, art);
  for (let i = 0; i < seconds * 60; i++) field.update(emitters, s.wind, 1000 / 60);
}

function smokingKeys(s: SimRenderState): string[] {
  return chimneyEmitters(s, commandsFor(s), ZOOM, null)
    .map((e) => e.key)
    .sort();
}

describe('chimney smoke: lived-in houses are heated in cold weather', () => {
  it('a cold day smokes from every lived-in house even when no firewood day was logged', () => {
    const s = state({ climate: weather(-5), buildings: [house(1, 98, 98, false), house(2, 103, 99, false)] });
    expect(smokingKeys(s)).toEqual(['chimney:1', 'chimney:2']);
  });

  it('a warm day without a burning hearth has no smoke', () => {
    const s = state({ climate: weather(18), buildings: [house(1, 98, 98, false), house(2, 103, 99, false)] });
    expect(smokingKeys(s)).toEqual([]);
  });

  it("the cold line is the villagers' comfort temperature (10 C): 9 C smokes, 11 C does not", () => {
    const b = [house(1, 98, 98, false)];
    expect(smokingKeys(state({ climate: weather(9), buildings: b }))).toEqual(['chimney:1']);
    expect(smokingKeys(state({ climate: weather(11), buildings: b }))).toEqual([]);
  });

  it('empty houses stay cold: 4 villagers fill one house (capacity 4), the second has no smoke', () => {
    const s = state({
      population: 4,
      climate: weather(-5),
      buildings: [house(1, 98, 98, true), house(2, 103, 99, true)],
    });
    expect(smokingKeys(s)).toEqual(['chimney:1']);
    expect(smokingKeys({ ...s, population: 5 })).toEqual(['chimney:1', 'chimney:2']);
    expect(smokingKeys({ ...s, population: 0 })).toEqual([]);
  });

  it('only standing houses smoke: no chimney on a construction site or a storehouse', () => {
    const s = state({
      climate: weather(-5),
      buildings: [
        house(1, 98, 98, true, false, 'under construction'),
        house(2, 103, 99, true, false, 'active', 'storehouse'),
      ],
    });
    expect(smokingKeys(s)).toEqual([]);
  });

  it('a storm-damaged house is still lived in and still heated', () => {
    const s = state({ climate: weather(-5), buildings: [house(1, 98, 98, false, false, 'damaged')] });
    expect(smokingKeys(s)).toEqual(['chimney:1']);
  });
});

describe('chimney smoke: only while the hearth burns', () => {
  it('emits one chimney per house whose hearth burns, none for a cold one', () => {
    const s = state({ buildings: [house(1, 98, 98, true), house(2, 103, 99, false)] });
    const commands = commandsFor(s);
    const emitters = chimneyEmitters(s, commands, ZOOM, null);
    expect(emitters).toHaveLength(1);
    expect(emitters[0].key).toBe('chimney:1');
    // The chimney rises above the house's foot, inside its sprite's width.
    const cmd = buildingCommand(commands, 0);
    expect(emitters[0].y).toBeLessThan(cmd.y);
  });

  it('a cold town has no smoke at all, however long it runs', () => {
    const field = new SmokeField(1);
    run(field, state({ buildings: [house(1, 98, 98, false), house(2, 103, 99, false)] }), 5);
    expect(field.active).toBe(0);
  });

  it('a burning hearth puffs smoke that rises and drifts downwind', () => {
    const field = new SmokeField(1);
    const s = state({ buildings: [house(1, 98, 98, true)], wind: { dx: 1, dy: -1 } });
    run(field, s, 3);
    expect(field.active).toBeGreaterThan(5);
    expect(field.active).toBeLessThanOrEqual(MAX_SMOKE_PUFFS);
    const [e] = chimneyEmitters(s, commandsFor(s), ZOOM, null);
    const puffs = field.puffs();
    // Wind (1, -1) in world tiles blows screen-right.
    expect(windToScreen(s.wind).x).toBeGreaterThan(0);
    const meanDx = puffs.reduce((a, p) => a + (p.x - e.x), 0) / puffs.length;
    const meanDy = puffs.reduce((a, p) => a + (p.y - e.y), 0) / puffs.length;
    expect(meanDx).toBeGreaterThan(2);
    expect(meanDy).toBeLessThan(-2);

    // The opposite wind blows it the other way.
    const west = new SmokeField(1);
    run(west, { ...s, wind: { dx: -1, dy: 1 } }, 3);
    const westDx = west.puffs().reduce((a, p) => a + (p.x - e.x), 0) / west.active;
    expect(westDx).toBeLessThan(-2);
  });

  it('a hearth already burning when first seen shows a whole plume on the first frame', () => {
    const field = new SmokeField(1);
    const s = state({ buildings: [house(1, 98, 98, true)], wind: { dx: 0, dy: 0 } });
    run(field, s, 1 / 60);
    // A steady plume of separate puffs, not one or two fresh ones.
    expect(field.active).toBeGreaterThanOrEqual(6);
    const [e] = chimneyEmitters(s, commandsFor(s), ZOOM, null);
    // Spread up the plume (the field moves puffs at zoom 1): the highest puff
    // is near where a puff rises in its whole life, well above the chimney.
    const top = Math.min(...field.puffs().map((p) => p.y));
    expect(e.y - top).toBeGreaterThan(18);
    // Steady state, not a growing pile: a second later it is about the same size.
    const first = field.active;
    run(field, s, 1);
    expect(Math.abs(field.active - first)).toBeLessThanOrEqual(3);
  });

  it('the smoke dies away once the hearth goes out', () => {
    const field = new SmokeField(1);
    run(field, state({ buildings: [house(1, 98, 98, true)] }), 3);
    expect(field.active).toBeGreaterThan(0);
    run(field, state({ buildings: [house(1, 98, 98, false)] }), 10);
    expect(field.active).toBe(0);
  });

  it('starts at the manifest chimney anchor when the house has art with one', () => {
    const s = state({ buildings: [house(1, 98, 98, true)] });
    const commands = commandsFor(s).map((c) =>
      c.entityKind === 'building'
        ? { ...c, texture: 'building/woodenHouse/active/Winter', anchor: [60, 102] as [number, number] }
        : c,
    );
    const art = {
      entry: (id: string) =>
        id === 'building/woodenHouse/active/Winter' ? { anchor: [60, 102], chimney: [80, 20] } : null,
    } as unknown as ArtManifest;
    const [e] = chimneyEmitters(s, commands, ZOOM, art);
    const cmd = buildingCommand(commands, 0);
    expect(e.x).toBe(cmd.x + (80 - 60) * ZOOM);
    expect(e.y).toBe(cmd.y + (20 - 102) * ZOOM);
  });
});

describe('chimney smoke stays on the world when the camera moves (no stray puffs)', () => {
  /** Commands and the smoke view for the camera at (cx, cy, zoom). */
  function viewAt(s: SimRenderState, cx: number, cy: number, zoom: number) {
    const commands = computeVisibleFrame({
      cameraX: cx,
      cameraY: cy,
      zoom,
      world,
      entities: buildEntities(s, 'Winter'),
      seasonIndex: 3,
      artReady: false,
      screenW: 1280,
      screenH: 720,
      selected: null,
      renderTime: 0,
    }).commands;
    return {
      commands,
      emitters: chimneyEmitters(s, commands, zoom, null),
      view: smokeView({ x: cx, y: cy, zoom }, 1280, 720),
    };
  }

  /** Every live puff lies in the plume of a chimney on screen this frame:
   *  above it by at most a whole life's rise, beside it by at most the
   *  jitter (no wind). Anything else is a stray sprite nothing explains. */
  function strays(field: SmokeField, emitters: ReadonlyArray<{ x: number; y: number }>, zoom: number) {
    return field
      .puffs()
      .filter(
        (p) =>
          !emitters.some((e) => Math.abs(p.x - e.x) <= 12 * zoom && p.y <= e.y + 2 * zoom && e.y - p.y <= 64 * zoom),
      );
  }

  const s = state({ buildings: [house(1, 98, 98, true), house(2, 103, 99, true)], wind: { dx: 0, dy: 0 } });

  it('the view follows the projection: a building command moves with the view origin', () => {
    const a = viewAt(s, 100, 100, 2);
    const b = viewAt(s, 101.5, 99.25, 2);
    const ca = buildingCommand(a.commands, 0);
    const cb = buildingCommand(b.commands, 0);
    expect(Math.abs(cb.x - ca.x - (b.view.x - a.view.x))).toBeLessThanOrEqual(1);
    expect(Math.abs(cb.y - ca.y - (b.view.y - a.view.y))).toBeLessThanOrEqual(1);
  });

  it('following a walking villager (camera panning every frame) leaves no puffs behind', () => {
    const field = new SmokeField(3);
    for (let i = 0; i < 4 * 60; i++) {
      // About a tile a second along the road, as follow mode tracks a walker.
      const { emitters, view } = viewAt(s, 100 + i / 60, 100 - i / 120, 2);
      field.update(emitters, s.wind, 1000 / 60, 2, view);
      if (i > 30) expect(strays(field, emitters, 2)).toEqual([]);
    }
    expect(field.active).toBeGreaterThan(10);
  });

  it('a camera jump carries every puff by the same screen offset as the chimneys', () => {
    const field = new SmokeField(4);
    const a = viewAt(s, 100, 100, 2);
    for (let i = 0; i < 120; i++) field.update(a.emitters, s.wind, 1000 / 60, 2, a.view);
    const before = field.puffs();
    const b = viewAt(s, 102, 101, 2);
    field.update(b.emitters, s.wind, 0, 2, b.view);
    const after = field.puffs().slice(0, before.length);
    const dx = b.view.x - a.view.x;
    const dy = b.view.y - a.view.y;
    expect(Math.abs(dx) + Math.abs(dy)).toBeGreaterThan(50);
    after.forEach((p, i) => {
      expect(p.x).toBeCloseTo(before[i].x + dx, 6);
      expect(p.y).toBeCloseTo(before[i].y + dy, 6);
    });
    expect(strays(field, b.emitters, 2)).toEqual([]);
  });

  it('zooming scales the plume with the town instead of stranding it', () => {
    const field = new SmokeField(5);
    const a = viewAt(s, 100, 100, 2);
    for (let i = 0; i < 120; i++) field.update(a.emitters, s.wind, 1000 / 60, 2, a.view);
    const b = viewAt(s, 100, 100, 3);
    field.update(b.emitters, s.wind, 0, 3, b.view);
    expect(field.active).toBeGreaterThan(10);
    expect(strays(field, b.emitters, 3)).toEqual([]);
  });

  it('the running effects system hands its camera to the smoke: no stray puffs in a followed autumn evening', () => {
    const evening = { ...s, season: 2, month: 6, timeOfDay: 20 * 60 + 30 };
    const camera = { state: { x: 100, y: 100, zoom: 2 } };
    const ctx = {
      worldContainer: new PIXI.Container(),
      camera,
      screenW: 1280,
      screenH: 720,
      app: { ticker: { deltaMS: 1000 / 60 } },
      artReady: false,
      art: null,
    } as unknown as RendererContext;
    const system = new EffectsSystem({ latest: evening });
    system.onInit(ctx);
    for (let i = 0; i < 4 * 60; i++) {
      camera.state = { x: 100 + i / 60, y: 100 - i / 120, zoom: 2 };
      const { commands, emitters } = viewAt(evening, camera.state.x, camera.state.y, 2);
      system.onFrame(ctx, commands);
      expect(strays(system.smoke, emitters, 2)).toEqual([]);
    }
    expect(system.smoke.active).toBeGreaterThan(10);
    system.onDestroy();
  });
});

describe('the effects debug line', () => {
  const lineFor = (camp: SimRenderState['camp']): string => {
    const s = state({ camp });
    const ctx = {
      worldContainer: new PIXI.Container(),
      camera: { state: { x: 100, y: 100, zoom: ZOOM } },
      screenW: 1280,
      screenH: 720,
      app: { ticker: { deltaMS: 0 } },
      artReady: false,
      art: null,
    } as unknown as RendererContext;
    const system = new EffectsSystem({ latest: s });
    system.onInit(ctx);
    system.onFrame(ctx, commandsFor(s));
    const [line] = system.onOverlay();
    system.onDestroy();
    return line.replace(/\(\d+ puffs\)/, '(n puffs)');
  };

  it.each(['lit', 'embers', 'cold'] as const)('says the campfire is %s, apart from the loads', (fireState) => {
    const camp = { fire: { x: 100, y: 100 }, fireState, tents: [], stockpile: { x: 103, y: 100 } };
    expect(lineFor(camp)).toBe(
      `effects: 0 chimneys smoking (n puffs), 0 tiles burning, campfire ${fireState}, 0 loads carried`,
    );
  });

  it('leaves the campfire out without a camp', () => {
    expect(lineFor(null)).toBe('effects: 0 chimneys smoking (n puffs), 0 tiles burning, 0 loads carried');
  });
});

describe('fire: only on burning tiles', () => {
  it('has no flames when nothing burns', () => {
    const s = state({ buildings: [house(1, 98, 98, true)] });
    expect(fireEmitters(s, commandsFor(s), ZOOM)).toEqual([]);
  });

  it('puts one flame on every visible burning tile and nowhere else', () => {
    const s = state({
      buildings: [house(1, 98, 98, false, true), house(2, 103, 99, false)],
      fires: [
        { x: 98, y: 98 },
        { x: 99, y: 98 },
        { x: 101, y: 102 },
      ],
    });
    const commands = commandsFor(s);
    const flames = fireEmitters(s, commands, ZOOM);
    expect(flames.map((f) => f.key).sort()).toEqual(['fire:101,102', 'fire:98,98', 'fire:99,98']);
    // Each flame stands on its tile's centre.
    for (const f of flames) {
      const [tx, ty] = f.key.slice('fire:'.length).split(',').map(Number);
      const floor = commands.find((c) => c.kind === 'floor' && c.tx === tx && c.ty === ty)!;
      expect(f.x).toBe(floor.x + 32 * ZOOM);
      expect(f.y).toBe(floor.y + 16 * ZOOM);
    }
  });

  it('skips burning tiles off screen', () => {
    const s = state({ fires: [{ x: 5, y: 5 }] });
    expect(fireEmitters(s, commandsFor(s), ZOOM)).toEqual([]);
  });

  it('animates: flame shapes change over time but stay on their tile', () => {
    const e = [{ key: 'fire:98,98', x: 400, y: 300 }];
    const a = flameShapes(e, 0, ZOOM);
    const b = flameShapes(e, 250, ZOOM);
    expect(a.length).toBeGreaterThan(0);
    expect(a).not.toEqual(b);
    for (const f of [...a, ...b]) {
      expect(Math.abs(f.x - 400)).toBeLessThanOrEqual(16 * ZOOM);
      expect(f.y).toBeLessThanOrEqual(300 + 2 * ZOOM);
      expect(f.height).toBeGreaterThan(0);
    }
    expect(flameShapes([], 0, ZOOM)).toEqual([]);
  });
});

describe('effect sprites: fire and smoke drawn from the manifest art', () => {
  const ROOT: unknown = JSON.parse(readFileSync(resolve(__dirname, '..', '..', 'assets', 'manifest.json'), 'utf8'));
  const art = new RealArtManifest(composeManifest(ROOT, bundledManifestFragments()).manifest as Manifest);
  const fire = art.entry(FIRE_ART)!;
  const smoke = art.entry(SMOKE_ART)!;

  it('the bundled manifest has fire and smoke art', () => {
    expect(fire).not.toBeNull();
    expect(smoke).not.toBeNull();
  });

  it('no art, no sprites: the drawn fallback stays in charge', () => {
    const field = new SmokeField(1);
    run(field, state({ buildings: [house(1, 98, 98, true)] }), 1);
    expect(fireSprites(null, [{ key: 'fire:1,1', x: 0, y: 0 }], 0)).toEqual([]);
    expect(smokeSprites(null, field)).toEqual([]);
  });

  it('one flame sprite per burning tile, its foot on the tile centre, cycling through the burn frames', () => {
    const emitters = [
      { key: 'fire:98,98', x: 400, y: 300 },
      { key: 'fire:99,98', x: 432, y: 316 },
    ];
    const frames = new Set<string>();
    for (let t = 0; t < 1000; t += 40) {
      const sprites = fireSprites(fire, emitters, t);
      expect(sprites).toHaveLength(2);
      sprites.forEach((s, i) => {
        expect([s.x, s.y]).toEqual([emitters[i].x, emitters[i].y]);
        expect(s.anchor).toEqual(fire.anchor);
        expect(s.frame.w).toBe(fire.frameData.frameWidth);
        expect(s.frame.h).toBe(fire.frameData.frameHeight);
        frames.add(`${i}:${s.frame.x}`);
      });
    }
    // Over a second each tile shows every frame of the loop.
    expect(frames.size).toBe(2 * fire.frameData.frameCount);
  });

  it('neighbouring fires do not flicker in step', () => {
    const emitters = Array.from({ length: 6 }, (_, i) => ({ key: `fire:${90 + i},98`, x: i * 32, y: 0 }));
    const sprites = fireSprites(fire, emitters, 0);
    expect(new Set(sprites.map((s) => s.frame.x)).size).toBeGreaterThan(1);
  });

  it('one smoke sprite per live puff, at the puff, its frame following the puff from birth to gone', () => {
    const field = new SmokeField(7);
    run(field, state({ buildings: [house(1, 98, 98, true)] }), 2);
    const puffs = field.puffs();
    const sprites = smokeSprites(smoke, field);
    expect(sprites).toHaveLength(puffs.length);
    const fw = smoke.frameData.frameWidth;
    const n = smoke.frameData.frameCount;
    const lifeOf = (p: { age: number }) => p.age / puffs.reduce((m, q) => Math.max(m, q.age), 0);
    sprites.forEach((s, i) => {
      expect([s.x, s.y]).toEqual([puffs[i].x, puffs[i].y]);
      expect(s.anchor).toEqual(smoke.anchor);
      expect(s.frame.x % fw).toBe(0);
      expect(s.frame.x / fw).toBeLessThan(n);
    });
    // The youngest puff draws an earlier frame than the oldest.
    const youngest = puffs.reduce((b, p, i) => (p.age < puffs[b].age ? i : b), 0);
    const oldest = puffs.reduce((b, p, i) => (p.age > puffs[b].age ? i : b), 0);
    expect(lifeOf(puffs[youngest])).toBeLessThan(lifeOf(puffs[oldest]));
    expect(sprites[youngest].frame.x).toBeLessThan(sprites[oldest].frame.x);
    expect(sprites[youngest].frame.x).toBe(0);
  });
});

describe('carried goods: a hauler shows its load on its back', () => {
  function villager(id: number, x: number, y: number, carry?: string): SimRenderState['villagers'][number] {
    return {
      id,
      name: `v${id}`,
      sex: 'male',
      ageYears: 30,
      dead: false,
      x,
      y,
      prevX: x,
      prevY: y,
      action: carry ? 'work at job' : 'idle',
      carrying: carry !== undefined,
      carry,
      direction: 0,
    };
  }

  it('draws one load per visible carrying villager, above its foot, shaped by the good', () => {
    const s = state({
      villagers: [
        villager(1, 100, 100, 'log'),
        villager(2, 101, 100),
        villager(3, 100, 101, 'game'),
        villager(4, 99, 100, 'stone'),
      ],
    });
    const commands = commandsFor(s);
    const loads = carriedGoods(s, commands, ZOOM);
    expect(loads.map((l) => l.villager).sort()).toEqual([1, 3, 4]);
    const byId = new Map(loads.map((l) => [l.villager, l]));
    expect(byId.get(1)!.shape).toBe('logs');
    expect(byId.get(3)!.shape).toBe('sack');
    expect(byId.get(4)!.shape).toBe('rock');
    // On the villager's back: above its foot (the tile centre; a command's x, y
    // is the tile's corner) by less than its ~30 px figure, horizontally on it.
    for (const l of loads) {
      const cmd = commands.find((c) => c.entityKind === 'villager' && c.id === l.villager)!;
      const foot = { x: cmd.x + HALF_TW * ZOOM, y: cmd.y + HALF_TH * ZOOM };
      expect(foot.y - l.y).toBeGreaterThan(8 * ZOOM);
      expect(foot.y - l.y).toBeLessThan(28 * ZOOM);
      expect(Math.abs(l.x - foot.x)).toBeLessThanOrEqual(6 * ZOOM);
    }
  });

  it('sorts each load just in front of its carrier: a building in front still hides both', () => {
    // A house whose front corner is a row in front of the carrier.
    const s = state({ villagers: [villager(1, 100, 100, 'log')], buildings: [house(9, 100, 100, false)] });
    const commands = commandsFor(s);
    const [load] = carriedGoods(s, commands, ZOOM);
    const carrier = commands.find((c) => c.entityKind === 'villager' && c.id === 1)!;
    const housed = commands.find((c) => c.entityKind === 'building')!;
    expect(housed.zIndex).toBeGreaterThan(carrier.zIndex);
    expect(load.zIndex).toBeGreaterThan(carrier.zIndex);
    expect(load.zIndex).toBeLessThan(housed.zIndex);
  });

  it('follows the carrier to where its sprite is placed this frame (its glide)', () => {
    const s = state({ villagers: [villager(1, 100, 100, 'log')] });
    const commands = commandsFor(s);
    const [still] = carriedGoods(s, commands, ZOOM);
    const [moved] = carriedGoods(s, commands, ZOOM, (cmd) => ({ ...cmd, x: cmd.x + 10, y: cmd.y + 4 }));
    expect(moved.x - still.x).toBe(10);
    expect(moved.y - still.y).toBe(4);
  });

  it('draws nothing for a carrier off screen or nobody carrying', () => {
    const offScreen = state({ villagers: [villager(1, 10, 10, 'log')] });
    expect(carriedGoods(offScreen, commandsFor(offScreen), ZOOM)).toEqual([]);
    const idle = state({ villagers: [villager(1, 100, 100)] });
    expect(carriedGoods(idle, commandsFor(idle), ZOOM)).toEqual([]);
  });
});

/**
 * A worker standing at its workshop shows its work advancing: a bar over its
 * head fills toward its next load (render-state `workProgress`). Watched
 * frames of a worker on the same tile then differ even when its pose aliases.
 */
describe('work bars: a worker at work shows its next load filling', () => {
  function worker(id: number, x: number, y: number, workProgress?: number): SimRenderState['villagers'][number] {
    return {
      id,
      name: `v${id}`,
      sex: 'male',
      ageYears: 30,
      dead: false,
      x,
      y,
      prevX: x,
      prevY: y,
      action: workProgress === undefined ? 'idle' : 'work at job',
      workProgress,
      direction: 0,
    };
  }

  it('draws one bar per visible worker at work, above its head, filled to its progress', () => {
    const s = state({ villagers: [worker(1, 100, 100, 0.25), worker(2, 101, 100), worker(3, 100, 101, 0.75)] });
    const commands = commandsFor(s);
    const bars = workBars(s, commands, ZOOM);
    expect(bars.map((b) => b.villager).sort()).toEqual([1, 3]);
    const byId = new Map(bars.map((b) => [b.villager, b]));
    expect(byId.get(1)!.progress).toBe(0.25);
    expect(byId.get(3)!.progress).toBe(0.75);
    for (const b of bars) {
      const cmd = commands.find((c) => c.entityKind === 'villager' && c.id === b.villager)!;
      // A command's x, y is its tile's corner; the foot is the tile centre
      // (art.ts footAnchor). Above its head (a 32 px frame), centred on it.
      const foot = { x: cmd.x + HALF_TW * ZOOM, y: cmd.y + HALF_TH * ZOOM };
      expect(foot.y - b.y).toBeGreaterThan(36 * ZOOM);
      expect(foot.y - b.y).toBeLessThan(48 * ZOOM);
      expect(b.x + b.width / 2).toBe(foot.x);
    }
  });

  it('follows the worker to where its sprite is placed this frame', () => {
    const s = state({ villagers: [worker(1, 100, 100, 0.5)] });
    const commands = commandsFor(s);
    const [still] = workBars(s, commands, ZOOM);
    const [moved] = workBars(s, commands, ZOOM, (cmd) => ({ ...cmd, x: cmd.x + 10, y: cmd.y + 4 }));
    expect([moved.x - still.x, moved.y - still.y]).toEqual([10, 4]);
  });

  it('draws nothing for a worker off screen, the dead, or nobody at work', () => {
    const offScreen = state({ villagers: [worker(1, 10, 10, 0.5)] });
    expect(workBars(offScreen, commandsFor(offScreen), ZOOM)).toEqual([]);
    const idle = state({ villagers: [worker(1, 100, 100)] });
    expect(workBars(idle, commandsFor(idle), ZOOM)).toEqual([]);
    const dead = state({ villagers: [{ ...worker(1, 100, 100, 0.5), dead: true }] });
    expect(workBars(dead, commandsFor(dead), ZOOM)).toEqual([]);
  });
});
