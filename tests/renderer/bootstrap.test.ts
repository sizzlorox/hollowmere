import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { DrawCommand } from '../../src/renderer/frame.js';
import type { RendererContext, RendererSystem } from '../../src/renderer/Renderer.js';
import { registry } from '../../src/renderer/registry.js';

// ------ mock pixi.js so init() resolves without a real GL canvas ------

vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  class FakeApplication {
    stage = new actual.Container();
    ticker = { add: () => {}, remove: () => {} };
    async init(): Promise<void> {
      return;
    }
    destroy(): void {
      return;
    }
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

// ------ fake DOM (vitest runs in Node, no document/canvas/Worker) ------

function fakeElement(): Record<string, unknown> {
  const ctx = {
    fillStyle: '',
    beginPath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    closePath: () => {},
    fill: () => {},
    fillRect: () => {},
    imageSmoothingEnabled: false,
  };
  const style: Record<string, string> = {};
  return {
    id: '',
    className: '',
    style,
    innerHTML: '',
    textContent: '',
    appendChild: (_n: Node) => undefined,
    removeChild: () => undefined,
    setAttribute: () => undefined,
    querySelector: () => null,
    addEventListener: () => undefined,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 640 }),
  };
}

function installDOM(): void {
  const app = fakeElement();
  (app as { id: string }).id = 'app';
  const shells: Record<string, Record<string, unknown>> = {};
  for (const id of ['inspector', 'chronicle', 'overlays', 'controls']) {
    shells[id] = fakeElement();
  }
  const body = {
    appendChild: (_n: Node) => undefined,
    removeChild: () => undefined,
  } as Record<string, unknown>;
  globalThis.document = {
    getElementById: (id: string) => {
      if (id === 'app') return app;
      return shells[id] ?? null;
    },
    createElement: () => fakeElement(),
    body,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  } as unknown as Document;
  globalThis.window = globalThis as unknown as Window;
  (globalThis as unknown as Window).addEventListener = () => {};
  let rafCb: ((t: number) => void) | null = null;
  (globalThis as unknown as { requestAnimationFrame: (cb: FrameRequestCallback) => number }).requestAnimationFrame = (
    cb: FrameRequestCallback,
  ): number => {
    rafCb = cb;
    return 0;
  };
}

// ------ probe system defined in this test file, NOT in index.ts or index.html ------

class ProbeSystem implements RendererSystem {
  readonly name = 'probe';
  initCalled = false;
  frameCount = 0;
  onInit(_ctx: RendererContext): void {
    this.initCalled = true;
  }
  onFrame(_ctx: RendererContext, _commands: DrawCommand[]): void {
    this.frameCount += 1;
  }
}

describe('index.html registry: a new piece plugs in without editing index.html', () => {
  beforeEach(() => {
    // Reset the shared registry so each test starts clean (bootstrap in a
    // previous test must not leak systems into this one).
    registry.systems.length = 0;
    installDOM();
  });

  afterEach(() => {
    registry.systems.length = 0;
  });

  it('runs a system registered in the index.html registry through bootstrap()', async () => {
    const probe = new ProbeSystem();
    registry.registerSystem(probe);

    // Dynamic import (not static): index.ts runs document.getElementById at
    // module scope and throws without #app, so we import it here after
    // installDOM(). This mirrors what the browser does after the inline
    // index.html script runs (window.Hollowmere.registry is set, then bootstrap
    // is invoked). index.html itself is never edited to add the probe.
    const { bootstrap } = await import('../../src/renderer/index.js');
    await bootstrap();

    expect(probe.initCalled).toBe(true);
  });
});
