import { afterEach, describe, it, expect, vi } from 'vitest';
import { OverlaySystem } from '../../src/renderer/systems/overlay.js';
import { InputSystem } from '../../src/renderer/systems/input.js';
import { SimFeed } from '../../src/renderer/sim-feed.js';
import { SEASONS } from '../../src/renderer/frame.js';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import { renderClimate, type SimRenderState } from '../../src/worker/render-state.js';
import { GameClock } from '../../src/sim/clock.js';
import { calendar, TICKS_PER_DAY } from '../../src/sim/config.js';

function fakeCtx(artReady: boolean): RendererContext {
  return {
    artReady,
    camera: { state: { x: 0, y: 0, zoom: 1 } },
    selected: null,
    follow: false,
    seasonIndex: 0,
    entities: [],
    systems: [],
    world: { seed: 42, width: 8, height: 8, getTile: () => undefined },
    worldContainer: { children: [] },
  } as unknown as RendererContext;
}

function hud(artReady: boolean): string[] {
  return new OverlaySystem().onOverlay(fakeCtx(artReady), []);
}

/** The sim's render state on `day` (0-based), calendar from the real clock. */
function simStateOnDay(day: number): SimRenderState {
  const clock = new GameClock(calendar);
  clock.ticks = day * TICKS_PER_DAY;
  return {
    tickCount: clock.ticks,
    season: clock.season,
    year: clock.year,
    month: clock.month,
    dayOfMonth: 0,
    timeOfDay: 0,
    population: 0,
    food: 0,
    climate: renderClimate(null),
    villagers: [],
    buildings: [],
    animals: [],
    trees: { full: true, tiles: [] },
    fires: [],
    fields: [],
    wind: { dx: 0, dy: 0 },
  };
}

/** Every season name the whole HUD prints (overlay system + sim feed). */
function hudSeasons(ctx: RendererContext, feed: SimFeed): string[] {
  const text = [...new OverlaySystem().onOverlay(ctx, []), ...feed.onOverlay(ctx, [])].join('\n');
  return text.match(new RegExp(`\\b(${SEASONS.join('|')})\\b`, 'g')) ?? [];
}

describe('status line art state', () => {
  it('reads "art loaded" once the manifest art is in, not "art art"', () => {
    const lines = hud(true);
    expect(lines.some((l) => /^art loaded\b/.test(l))).toBe(true);
    expect(lines.join(' ')).not.toMatch(/art art/);
  });

  it('reads "art placeholder" before the art is in', () => {
    expect(hud(false).some((l) => /^art placeholder\b/.test(l))).toBe(true);
  });
});

describe('HUD season comes from the sim', () => {
  type Listener = (evt: unknown) => void;
  const windowListeners = new Map<string, Listener[]>();

  afterEach(() => {
    vi.unstubAllGlobals();
    windowListeners.clear();
  });

  function pressKey(key: string): void {
    for (const l of windowListeners.get('keydown') ?? []) l({ key, preventDefault: () => {} });
  }

  it("day 100: the HUD prints one season, the sim's (Summer), and draws in it", () => {
    const state = simStateOnDay(100);
    expect(SEASONS[state.season]).toBe('Summer'); // day 100 = month 3 = Summer
    const ctx = fakeCtx(true); // renderer starts in Spring (seasonIndex 0)
    const feed = new SimFeed();
    feed.accept(state);
    feed.onFrame(ctx, []);
    expect(hudSeasons(ctx, feed)).toEqual(['Summer']);
    expect(SEASONS[ctx.seasonIndex]).toBe('Summer');
  });

  it('no key moves the drawn season off the sim season', () => {
    vi.stubGlobal('window', {
      addEventListener: (type: string, l: Listener) => {
        windowListeners.set(type, [...(windowListeners.get(type) ?? []), l]);
      },
    });
    const canvas = { addEventListener: () => {} } as unknown as HTMLCanvasElement;
    const ctx = fakeCtx(true);
    const input = new InputSystem(canvas);
    input.onInit(ctx);
    const feed = new SimFeed();
    feed.accept(simStateOnDay(100));
    feed.onFrame(ctx, []);
    for (const key of ['s', 'S', 's', 'S']) {
      pressKey(key);
      feed.onFrame(ctx, []);
      expect(SEASONS[ctx.seasonIndex]).toBe('Summer');
      expect(hudSeasons(ctx, feed)).toEqual(['Summer']);
    }
  });
});
