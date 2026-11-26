import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as PIXI from 'pixi.js';
import type { DrawCommand } from '../../src/renderer/frame.js';
import {
  Renderer,
  type RendererSystem,
  type RendererContext,
} from '../../src/renderer/Renderer.js';
import { generateWorld } from '../../src/sim/worldgen.js';

// ------ DOM stub (Node has no document/canvas/window) ------

function makeFakeCanvas() {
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
  return {
    width: 0,
    height: 0,
    style: {},
    textContent: '',
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 640 }),
    addEventListener: () => {},
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    remove: () => {},
  };
}

function installDOM(): void {
  const createElement = (tag: string) => {
    if (tag === 'canvas') return makeFakeCanvas();
    return makeFakeCanvas();
  };
  globalThis.document = {
    createElement,
    addEventListener: () => {},
    removeEventListener: () => {},
    body: { appendChild: () => {}, removeChild: () => {} },
  } as unknown as Document;
  globalThis.window = globalThis as unknown as Window;
  (globalThis as unknown as Window).addEventListener = () => {};
}

// ------ Mock PIXI Application + Texture so init() resolves without a real GL canvas ------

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
    // Texture.from(canvas) has no real canvas in Node; return a texture with a
    // real baseTexture so the placeholder atlas can slice it.
    Texture: class extends actual.Texture {
      static from(): typeof actual.Texture.prototype {
        return new actual.Texture();
      }
    },
  };
});

/** A probe system defined in this test file — it is NOT part of Renderer.ts.
 *  Registering it here proves a new piece plugs in without editing Renderer.ts. */
class ProbeSystem implements RendererSystem {
  readonly name = 'probe';
  readonly calls: string[] = [];
  onFrameCommands: DrawCommand[][] = [];
  inputEvents: PointerEvent[] = [];
  initCtx: RendererContext | null = null;

  onInit(ctx: RendererContext): void {
    this.initCtx = ctx;
    this.calls.push('init');
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    this.calls.push('frame');
    this.onFrameCommands.push(commands);
  }

  onOverlay(ctx: RendererContext, commands: DrawCommand[]): string[] {
    this.calls.push('overlay');
    return [`probe overlay: ${commands.length} commands`];
  }

  onInput(ctx: RendererContext, event: PointerEvent): boolean {
    this.calls.push('input');
    this.inputEvents.push(event);
    return true;
  }

  onDestroy(ctx: RendererContext): void {
    this.calls.push('destroy');
  }
}

type TickerCb = (t: { deltaTime: number }) => void;

function oneTick(renderer: Renderer): void {
  const field = (renderer as unknown as { tickerCb: TickerCb }).tickerCb;
  expect(field).not.toBeNull();
  field({ deltaTime: 1 });
}

describe('renderer registry', () => {
  let container: HTMLElement & { appendChild: (n: Node) => void };

  beforeEach(() => {
    installDOM();
    const doc = globalThis.document as Document;
    const el = doc.createElement('div') as HTMLElement & {
      appendChild: (n: Node) => void;
      _children?: Node[];
      textContent: string;
    };
    el.style.position = 'relative';
    el._children = [];
    el.appendChild = (n) => el._children!.push(n);
    Object.defineProperty(el, 'textContent', {
      get: () => (el._children || [])
        .map((c) => (c as { textContent?: string }).textContent || '')
        .join('\n'),
    });
    container = el;
    doc.body.appendChild(container);
  });

  afterEach(() => {
    const doc = globalThis.document as Document | undefined;
    if (doc && container.parentNode) doc.body.removeChild(container);
    (globalThis.document as unknown) = undefined;
  });

  it('constructs with a generated world and placed entities', () => {
    const r = new Renderer(container, 7);
    const world = (r as unknown as { world: { seed: number; width: number } }).world;
    expect(world.seed).toBe(7);
    expect(world.width).toBeGreaterThan(0);
    const entities = (r as unknown as { entities: { length: number } }).entities;
    expect(entities.length).toBe(220);
  });

  it('runs a registered system\'s hooks without editing Renderer.ts', async () => {
    const r = new Renderer(container, 3);
    const probe = new ProbeSystem();
    r.registerSystem(probe);

    await r.init();
    expect(probe.calls).toContain('init');
    expect(probe.initCtx).not.toBeNull();

    oneTick(r);
    expect(probe.calls.filter((c) => c === 'frame')).toHaveLength(1);
    expect(probe.onFrameCommands[0].length).toBeGreaterThan(0);
    // Overlay is built from every system's onOverlay, including the probe.
    expect(container.textContent).toContain('probe overlay:');
  });

  it('runs multiple registered systems in registration order', async () => {
    const r = new Renderer(container, 3);
    const a = new ProbeSystem();
    a.name = 'a';
    const b = new ProbeSystem();
    b.name = 'b';
    r.registerSystem(a);
    r.registerSystem(b);

    await r.init();
    oneTick(r);
    expect(a.calls).toContain('init');
    expect(b.calls).toContain('init');
    expect(a.onFrameCommands.length).toBe(1);
    expect(b.onFrameCommands.length).toBe(1);
  });

  it('setWorld / setEntities swap the rendered state (worker feed hook)', async () => {
    const r = new Renderer(container, 3);
    const probe = new ProbeSystem();
    r.registerSystem(probe);
    await r.init();

    const originalWorld = (r as unknown as { world: { seed: number } }).world;
    r.setWorld(generateWorld(99));
    r.setEntities([]);
    oneTick(r);

    // The overlay is rebuilt from ctx.world each frame, so it reflects the new seed.
    expect(container.textContent).toContain('seed 99');
    expect(container.textContent).not.toContain(`seed ${originalWorld.seed}`);
    // The frame system received the swapped (empty) entities -> no entity commands.
    const last = probe.onFrameCommands[probe.onFrameCommands.length - 1];
    const entities = last.filter((c) => c.kind === 'entity');
    expect(entities).toHaveLength(0);
  });

  it('destroys the app and runs onDestroy', async () => {
    const r = new Renderer(container, 3);
    const probe = new ProbeSystem();
    r.registerSystem(probe);
    await r.init();
    r.destroy();
    expect(probe.calls).toContain('destroy');
  });
});
