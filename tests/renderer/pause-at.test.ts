/** window.Hollowmere.pauseAt: when it says the page shows the tick, and when it gives up. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PauseSystem } from '../../src/renderer/pause-at.js';

/** A page whose sim pauses on `tick` and whose renderer draws when told to. */
function page(tick: number) {
  let wait: { ok: () => void; no: (why: Error) => void } | null = null;
  const shown = { tick, panels: 0 };
  const system = new PauseSystem({
    sim: { pauseAt: async () => tick, refresh: async () => {} },
    renderer: {
      drawnAtRest: () => new Promise<void>((ok, no) => (wait = { ok, no })),
      dropWait: (why) => wait?.no(new Error(why)),
    },
    shownTick: () => shown.tick,
    drawPanels: () => void shown.panels++,
  });
  const waiting = () => vi.waitFor(() => expect(wait).not.toBeNull());
  return { shown, system, waiting, drawn: () => wait?.ok() };
}

/** A document that is hidden or not, and says so when it changes. */
class FakeDocument extends EventTarget {
  hidden = false;
  hide(): void {
    this.hidden = true;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

describe('pauseAt on the page', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('resolves with the tick on screen once the panels and the frame show it', async () => {
    const p = page(500);
    const paused = p.system.pauseAt(480);
    await p.waiting();
    p.system.onFrame();
    expect(p.shown.panels).toBe(1);
    p.drawn();
    expect(await paused).toBe(500);
  });

  it('gives up when the town runs on before it is drawn at rest', async () => {
    const p = page(500);
    const paused = p.system.pauseAt(500);
    await p.waiting();
    p.shown.tick = 503;
    p.system.onFrame();
    await expect(paused).rejects.toThrow('tick 503');
  });

  it('gives up when the town ran on before the frame was waited for', async () => {
    const p = page(500);
    p.shown.tick = 501;
    await expect(p.system.pauseAt(500)).rejects.toThrow('tick 501');
  });

  it('gives up on a hidden page, which draws no frames: hidden already, or while it waits', async () => {
    const doc = new FakeDocument();
    vi.stubGlobal('document', doc);
    const p = page(500);
    p.system.onInit();
    const paused = p.system.pauseAt(500);
    await p.waiting();
    doc.hide();
    await expect(paused).rejects.toThrow('hidden');
    await expect(p.system.pauseAt(500)).rejects.toThrow('hidden');
    p.system.onDestroy();
  });
});
