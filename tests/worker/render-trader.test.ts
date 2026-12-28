/**
 * The trader on screen: from the running town, through the render stream, to a
 * walking figure in their own art that opens the trading post when clicked.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { ArtManifest, entityArt, type Manifest } from '../../src/renderer/art.js';
import { computeVisibleFrame, isMover, type PlaceEntity } from '../../src/renderer/frame.js';
import { HALF_TH, HALF_TW } from '../../src/renderer/iso.js';
import { ClickToInspectSystem, type InspectUI } from '../../src/renderer/inspect.js';
import { bundledManifestFragments } from '../../src/renderer/manifest-fragments.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import type { Entity } from '../../src/sim/ecs.js';
import { traderOf } from '../../src/sim/systems/trader.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import { townEvents } from '../../src/worker/handlers.js';
import { init } from '../../src/worker/lifecycle.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';
import { awaitTrader, passTime, raisePost } from '../sim/trader-town.js';

const root: unknown = JSON.parse(readFileSync(resolve(__dirname, '../../assets/manifest.json'), 'utf8'));
const art = new ArtManifest(composeManifest(root, bundledManifestFragments()).manifest as Manifest);

let post: Entity;
beforeEach(() => {
  init(42);
  post = raisePost(ww.settlement!);
  ww.settlement!.economy.putBack('log', 1000);
});
afterEach(() => init(42));

const drawn = (): PlaceEntity[] => buildEntities(renderState(), 'Summer').filter((e) => e.kind === 'trader');
const until = (doing: string): boolean =>
  passTime(ww.settlement!, 2 * TICKS_PER_DAY, () => traderOf(ww.settlement!).seen()?.doing === doing);

/** What a click on `e` opens. */
function clicked(e: PlaceEntity): unknown[] {
  const calls: unknown[] = [];
  const call =
    (kind: string) =>
    (...ids: number[]) =>
      void calls.push([kind, ...ids]);
  const ui = {
    selectVillager: call('villager'),
    selectAnimal: call('animal'),
    selectBuilding: call('building'),
    selectTree: call('tree'),
    selectTile: call('tile'),
  } as unknown as InspectUI;
  const ctx = {
    app: { canvas: { getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 640 }) } },
    camera: { state: { x: e.tx, y: e.ty, zoom: 1 } },
    entities: [e],
    selected: null,
    follow: false,
  } as unknown as RendererContext;
  const system = new ClickToInspectSystem(ui);
  const { commands } = computeVisibleFrame({
    cameraX: e.tx,
    cameraY: e.ty,
    zoom: 1,
    world: ww.currentWorld!,
    entities: [e],
    seasonIndex: 1,
    artReady: false,
    screenW: 960,
    screenH: 640,
    selected: null,
    renderTime: 0,
  });
  system.onFrame(ctx, commands);
  // The middle of the figure (the adult placeholder is 20 px tall).
  const figure = commands.find((c) => c.entityKind === 'trader')!;
  const at = { clientX: figure.x + HALF_TW, clientY: figure.y + HALF_TH - 10 };
  system.onInput(ctx, { type: 'pointerdown', ...at } as PointerEvent);
  system.onInput(ctx, { type: 'pointerup', ...at } as PointerEvent);
  return calls;
}

describe('the trader on screen', () => {
  it('is nobody until one comes, then one figure walking in, standing, and walking out', () => {
    expect(drawn()).toEqual([]);
    awaitTrader(ww.settlement!);
    const people = buildEntities(renderState(), 'Summer').filter((e) => e.kind === 'villager').length;
    expect(people).toBe(ww.settlement!.state.population);
    for (const [doing, action] of [
      ['coming', 'walk'],
      ['trading', 'idle'],
      ['leaving', 'walk'],
    ] as const) {
      expect(until(doing)).toBe(true);
      const at = traderOf(ww.settlement!).seen()!;
      expect(drawn()).toMatchObject([{ tx: at.x, ty: at.y, action }]);
    }
    expect(passTime(ww.settlement!, TICKS_PER_DAY, () => drawn().length === 0)).toBe(true);
  });

  it('glides between tiles as villagers do and wears art of their own, facing where they go', () => {
    expect(isMover('trader')).toBe(true);
    awaitTrader(ww.settlement!);
    const walker = drawn()[0];
    expect(entityArt(art, walker, 0)?.gameId).toBe('animation/villager_trader/walk');
    // Two steps on, the facing drawn is the way actually walked.
    passTime(ww.settlement!, 1);
    const next = drawn()[0];
    const [dx, dy] = [next.tx - walker.tx, next.ty - walker.ty];
    expect(Math.max(Math.abs(dx), Math.abs(dy))).toBe(1);
    const turn = (walker.direction * Math.PI) / 4;
    expect(-Math.sin(turn) * (dx - dy) + Math.cos(turn) * (dx + dy)).toBeGreaterThan(0.9);
    until('trading');
    expect(entityArt(art, drawn()[0], 0)?.gameId).toBe('animation/villager_trader/idle');
  });

  it('opens the trading post when clicked, whose line says what the trader is about', () => {
    const index = ww.settlement!.getBuildingSites().findIndex((b) => b.typeId === 'tradingPost');
    expect(buildingAgent(index)?.activity).toBe('open, no trader in town');
    awaitTrader(ww.settlement!);
    expect(clicked(drawn()[0])).toEqual([['building', index]]);
    expect(buildingAgent(index)?.activity).toMatch(/^Trader \w+ of \w+ is on the way$/);
    until('trading');
    expect(buildingAgent(index)?.activity).toMatch(/is laying out wares$/);
    passTime(ww.settlement!, 61);
    expect(buildingAgent(index)?.activity).toMatch(/is packing up$/);
  });

  it('opens the post they come for, not an older one left in ruins', () => {
    ww.settlement!.world.getComponent(post, Building)!.state = 'ruin';
    const rebuilt = raisePost(ww.settlement!);
    const index = ww.settlement!.getBuildingSites().findIndex((b) => b.entity === rebuilt);
    awaitTrader(ww.settlement!);
    expect(clicked(drawn()[0])).toEqual([['building', index]]);
    expect(buildingAgent(index)?.activity).toMatch(/is on the way$/);
  });

  it('is still a figure on a tile once the post has burned down', () => {
    awaitTrader(ww.settlement!);
    ww.settlement!.world.destroyEntity(post);
    const e = drawn()[0];
    expect(clicked(e)).toEqual([['tile', e.tx, e.ty]]);
  });
});

describe('the trader in the chronicle feed', () => {
  it('names both sides of the barter, at the post, in order with the rest', () => {
    awaitTrader(ww.settlement!);
    passTime(ww.settlement!, TICKS_PER_DAY, () => traderOf(ww.settlement!).notes().length === 2);
    const trades = townEvents().filter((e) => e.kind === 'trade');
    expect(trades.map((e) => e.text)).toEqual([
      expect.stringMatching(/^Trader \w+ of \w+ comes (down the road|along the river) with /),
      expect.stringMatching(/^Trader \w+ of \w+ barters at the trading post: Hollowmere gives .+ for .+/),
    ]);
    const ticks = townEvents().map((e) => e.tick);
    expect(ticks).toEqual([...ticks].sort((a, b) => a - b));
    until('trading');
    const { x, y } = traderOf(ww.settlement!).seen()!;
    expect(trades.map((e) => [e.x, e.y])).toEqual([
      [x, y],
      [x, y],
    ]);
  });
});
