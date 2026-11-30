import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { DrawCommand } from '../../src/renderer/frame.js';
import type { RendererContext, RendererSystem } from '../../src/renderer/Renderer.js';
import { registry } from '../../src/renderer/registry.js';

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
  const body = { appendChild: () => undefined, removeChild: () => undefined } as Record<string, unknown>;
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
  globalThis.window = globalThis as unknown as Window & typeof globalThis;
  (globalThis as unknown as Window).addEventListener = () => {};
  (globalThis as unknown as { requestAnimationFrame: (cb: FrameRequestCallback) => number }).requestAnimationFrame = (
    _cb: FrameRequestCallback,
  ): number => 0;
}

class ProbeSystem implements RendererSystem {
  readonly name = 'probe';
  initCalled = false;
  onInit(_ctx: RendererContext): void {
    this.initCalled = true;
  }
  onFrame(_ctx: RendererContext, _commands: DrawCommand[]): void {
    // no-op
  }
}

describe('registry: invalid system registrations fail clearly', () => {
  beforeEach(() => {
    registry.systems.length = 0;
    installDOM();
  });
  afterEach(() => {
    registry.systems.length = 0;
  });

  it('registerSystem(null) throws a clear error instead of an opaque init crash', async () => {
    registry.registerSystem(null as unknown as RendererSystem);
    const { bootstrap } = await import('../../src/renderer/index.js');
    await expect(bootstrap()).rejects.toThrow(
      'renderer: cannot register a null, undefined, or non-object system',
    );
  });

  it('registerSystem(undefined) throws a clear error', async () => {
    registry.registerSystem(undefined as unknown as RendererSystem);
    const { bootstrap } = await import('../../src/renderer/index.js');
    await expect(bootstrap()).rejects.toThrow(
      'renderer: cannot register a null, undefined, or non-object system',
    );
  });

  it('a valid system registered in the index.html registry runs through bootstrap()', async () => {
    const probe = new ProbeSystem();
    registry.registerSystem(probe);
    const { bootstrap } = await import('../../src/renderer/index.js');
    await bootstrap();
    expect(probe.initCalled).toBe(true);
  });
});
