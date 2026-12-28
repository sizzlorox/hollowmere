import { describe, it, expect, vi, afterEach } from 'vitest';
import { Renderer } from '../../src/renderer/Renderer.js';
import { makeFake2dContext } from './fake-canvas.js';

const resized: number[][] = [];

vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  class FakeApplication {
    stage = new actual.Container();
    renderer = { resize: (w: number, h: number) => resized.push([w, h]) };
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

describe('Renderer window resize', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('takes a resize made while it was still starting up', async () => {
    resized.length = 0;
    const win = { innerWidth: 1280, innerHeight: 800, addEventListener: () => {}, removeEventListener: () => {} };
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', {
      createElement: fakeElement,
      addEventListener: () => {},
      removeEventListener: () => {},
      body: fakeElement(),
    });
    const r = new Renderer(fakeElement() as unknown as HTMLElement, 3);
    const started = r.init();
    [win.innerWidth, win.innerHeight] = [800, 1280];
    await started;
    expect(resized).toEqual([[800, 1280]]);
    r.destroy();
  });

  it('resizes the canvas with the browser window until destroyed', async () => {
    resized.length = 0;
    const listeners = new Map<string, () => void>();
    const win = {
      innerWidth: 1280,
      innerHeight: 800,
      addEventListener: (type: string, cb: () => void) => listeners.set(type, cb),
      removeEventListener: (type: string) => listeners.delete(type),
    };
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', {
      createElement: fakeElement,
      addEventListener: () => {},
      removeEventListener: () => {},
      body: fakeElement(),
    });
    const r = new Renderer(fakeElement() as unknown as HTMLElement, 3);
    await r.init();
    [win.innerWidth, win.innerHeight] = [1920, 1080];
    listeners.get('resize')?.();
    expect(resized).toEqual([[1920, 1080]]);
    r.destroy();
    expect(listeners.has('resize')).toBe(false);
  });
});
