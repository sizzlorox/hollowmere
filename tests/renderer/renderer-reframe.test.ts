/** A villager of a framed town is never drawn off the canvas. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Renderer } from '../../src/renderer/Renderer.js';
import type { PlaceEntity } from '../../src/renderer/frame.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { makeFake2dContext } from './fake-canvas.js';

vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  class FakeApplication {
    stage = new actual.Container();
    renderer = { resize: () => {} };
    ticker = { add: () => {}, remove: () => {} };
    async init(): Promise<void> {}
    destroy(): void {}
  }
  return {
    ...actual,
    Application: FakeApplication,
    Texture: class extends actual.Texture {
      static from(): typeof actual.Texture.prototype {
        return new actual.Texture();
      }
    },
  };
});

const hud = { left: 0, top: 0, right: 1280, bottom: 40, width: 1280, height: 40 };

function fakeElement(): Record<string, unknown> {
  const ctx = makeFake2dContext();
  return {
    width: 0,
    height: 0,
    style: {},
    textContent: '',
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 640 }),
    addEventListener: () => {},
    appendChild: () => {},
    remove: () => {},
  };
}

interface Drawn {
  total: number;
  rects: { left: number; right: number }[];
}

const villager = (id: number, tx: number): PlaceEntity => {
  return { id, kind: 'villager', tx, ty: 30, direction: 0, season: 'summer', action: 'idle' };
};

/** A running renderer; `frame` draws these entities `ms` after the last frame. */
async function game(): Promise<(ms: number, entities: PlaceEntity[]) => Drawn> {
  const win: Record<string, unknown> = {
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', {
    createElement: fakeElement,
    getElementById: (id: string) => (id === 'hud' ? { getBoundingClientRect: () => hud } : null),
    addEventListener: () => {},
    removeEventListener: () => {},
    body: fakeElement(),
  });
  let now = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const r = new Renderer(fakeElement() as unknown as HTMLElement, 3);
  await r.init();
  r.setWorld(generateWorld(3, 64, 64));
  return (ms, entities) => {
    now += ms;
    r.setEntities(entities);
    (r as unknown as { renderFrame(): void }).renderFrame();
    return (win.Hollowmere as { drawnRects(kinds: string[]): Drawn }).drawnRects(['villager']);
  };
}

function expectAllOnCanvas({ total, rects }: Drawn): void {
  expect(rects).toHaveLength(total);
  for (const rect of rects) {
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(1280);
  }
}

describe('Renderer framing', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('re-frames for a villager who has walked out of view before it draws that frame', async () => {
    const frame = await game();
    frame(0, [villager(1, 30), villager(2, 31)]);

    expectAllOnCanvas(frame(16, [villager(1, 30), villager(2, 44)]));
  });

  it('keeps in view a villager drawn far behind its tile on a slow page', async () => {
    const frame = await game();
    frame(0, [villager(1, 30), villager(2, 31)]);

    expectAllOnCanvas(frame(250, [villager(1, 44), villager(2, 45)]));
  });
});
