import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MAX_BATCH_TEXTURES, capBatchTextures } from '../../src/renderer/batch-limit.js';
import { Renderer } from '../../src/renderer/Renderer.js';
import { makeFake2dContext } from './fake-canvas.js';

describe('capBatchTextures', () => {
  it('lowers a 16-texture batch limit to MAX_BATCH_TEXTURES', () => {
    const limits = { maxBatchableTextures: 16 };
    capBatchTextures(limits);
    expect(limits.maxBatchableTextures).toBe(MAX_BATCH_TEXTURES);
    // The bench measured 4 as fastest under software GL (docs/devlog/31-software-gl-fps.md).
    expect(MAX_BATCH_TEXTURES).toBe(4);
  });

  it('never raises a limit the GPU sets lower', () => {
    const limits = { maxBatchableTextures: 2 };
    capBatchTextures(limits);
    expect(limits.maxBatchableTextures).toBe(2);
  });

  it('does nothing without a renderer limits object', () => {
    expect(() => capBatchTextures(undefined)).not.toThrow();
  });
});

// ------ Renderer.init applies the cap before the first frame is batched ------

const limits = { maxBatchableTextures: 16 };
let limitAtFirstTick = -1;

vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  class FakeApplication {
    stage = new actual.Container();
    renderer = { limits };
    ticker = {
      add: () => {
        // Pixi batches on its first rendered tick; the cap must be in by then.
        limitAtFirstTick = limits.maxBatchableTextures;
      },
      remove: () => {},
    };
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

describe('Renderer.init', () => {
  beforeEach(() => {
    globalThis.document = {
      createElement: fakeElement,
      addEventListener: () => {},
      removeEventListener: () => {},
      body: { appendChild: () => {}, removeChild: () => {} },
    } as unknown as Document;
    globalThis.window = globalThis as unknown as Window & typeof globalThis;
    (globalThis as unknown as Window).addEventListener = () => {};
  });

  afterEach(() => {
    (globalThis.document as unknown) = undefined;
  });

  it('caps the batch texture limit before the ticker starts rendering', async () => {
    const r = new Renderer(fakeElement() as unknown as HTMLElement, 3);
    await r.init();
    expect(limits.maxBatchableTextures).toBe(MAX_BATCH_TEXTURES);
    expect(limitAtFirstTick).toBe(MAX_BATCH_TEXTURES);
  });
});
