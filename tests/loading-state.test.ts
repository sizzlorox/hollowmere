/**
 * First open shows a plain loading screen until the finished world can be
 * drawn: never bare terrain, coloured placeholders or the HUD's debug lines.
 * The readiness condition is tested alone; the wiring is tested in a browser
 * on the production build, with the scripts and the art held back in turn.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build, preview, type PreviewServer } from 'vite';
import { chromium, type Browser, type Page, type Route } from 'playwright';
import { copyArtAssets } from '../scripts/copy-art-assets.js';
import { HUD_REFRESH_MS } from '../src/renderer/Renderer.js';
import { SETTLE_FRAMES, WorldReadiness, type WorldInputs } from '../src/renderer/loading-state.js';

const READY: WorldInputs = { simReady: true, artReady: true, hasArt: true };

/** The verdict of each frame, frames `stepMs` apart. */
function verdicts(readiness: WorldReadiness, inputs: WorldInputs[], stepMs: number): boolean[] {
  return inputs.map((s, i) => readiness.frame(s, i * stepMs));
}

describe('WorldReadiness: when the loading screen may lift', () => {
  it.each<[string, WorldInputs]>([
    ['the sim is not at its start date', { ...READY, simReady: false }],
    ['the art is still loading', { ...READY, artReady: false }],
    ['the art manifest could not be loaded', { ...READY, hasArt: false }],
  ])('never while %s', (_why, inputs) => {
    expect(verdicts(new WorldReadiness(), Array(50).fill(inputs), 100)).not.toContain(true);
  });

  it('waits for a HUD refresh, so the debug lines are gone, at a high frame rate', () => {
    const step = 10;
    const first = verdicts(new WorldReadiness(), Array(100).fill(READY), step).indexOf(true);
    expect(first * step).toBe(HUD_REFRESH_MS);
  });

  it('waits for the town to be drawn and framed when frames are slow', () => {
    const first = verdicts(new WorldReadiness(), Array(10).fill(READY), HUD_REFRESH_MS * 4).indexOf(true);
    expect(first).toBe(SETTLE_FRAMES);
  });

  it('starts the wait only once everything is in, and starts over if an input drops', () => {
    const readiness = new WorldReadiness();
    const late = [...Array(20).fill({ ...READY, artReady: false }), READY];
    expect(verdicts(readiness, late, 1000)).not.toContain(true);
    expect(readiness.frame({ ...READY, simReady: false }, 30_000)).toBe(false);
    expect(readiness.frame(READY, 60_000)).toBe(false);
  });
});

/** What the viewer sees now. `leaks` names anything unfinished on screen. */
interface Seen {
  loading: boolean;
  text: string;
  leaks: string[];
}

/** Runs in the page, so it may use nothing from this file. */
function look(): Seen {
  const shown = (el: Element | null): boolean => !!el && el.checkVisibility({ visibilityProperty: true });
  const cover = document.getElementById('loading');
  const loading = shown(cover);
  const leaks: string[] = [];
  const game = (window as unknown as { Hollowmere?: { placeholderCount?: number; villagers?: () => unknown[] } })
    .Hollowmere;
  if (loading) {
    const points = [
      [20, 12],
      [30, 80],
      [innerWidth - 40, 80],
      [innerWidth / 2, innerHeight / 2],
      [30, innerHeight - 20],
    ] as const;
    for (const [x, y] of points) {
      const top = document.elementFromPoint(x, y);
      if (!top || !cover!.contains(top)) leaks.push(`${top?.id || top?.tagName} over the loading screen at ${x},${y}`);
    }
    for (const id of ['hud', 'controls', 'overlays', 'inspector', 'chronicle', 'statistics']) {
      if (shown(document.getElementById(id))) leaks.push(`#${id} visible while loading`);
    }
  } else {
    const hud = document.getElementById('hud')?.textContent ?? '';
    if (!hud.startsWith('Year 1') || /isometric render|art placeholder|sprites/.test(hud)) leaks.push(`HUD: ${hud}`);
    if (game?.placeholderCount !== 0) leaks.push(`${game?.placeholderCount} placeholders`);
    if (!game?.villagers?.().length) leaks.push('no settlers');
  }
  return { loading, text: cover?.textContent ?? '', leaks };
}

describe('first open in a browser', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'hollowmere-loading-'));
  let server: PreviewServer | undefined;
  let browser: Browser | undefined;

  beforeAll(async () => {
    await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } });
    copyArtAssets(outDir);
    server = await preview({ logLevel: 'error', build: { outDir }, preview: { port: 4273, strictPort: false } });
    browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  }, 240_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
    rmSync(outDir, { recursive: true, force: true });
  }, 60_000);

  async function withPage(use: (page: Page) => Promise<void>): Promise<void> {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 720 } });
    try {
      await use(page);
    } finally {
      await page.close();
    }
  }

  const go = (page: Page) => page.goto(server!.resolvedUrls!.local[0]!, { waitUntil: 'commit' });

  const simLive = (page: Page) =>
    page.waitForFunction(
      () =>
        ((window as unknown as { Hollowmere?: { status?: () => { tickCount: number } } }).Hollowmere?.status?.()
          .tickCount ?? 0) > 0,
      undefined,
      { timeout: 120_000 },
    );

  const lifted = (page: Page) =>
    page.waitForFunction(() => document.getElementById('loading')?.checkVisibility() === false, undefined, {
      timeout: 120_000,
    });

  /** Hold every request matching `url` until the returned release is called. */
  async function hold(page: Page, url: RegExp): Promise<() => Promise<void>> {
    const held: Route[] = [];
    let released = false;
    await page.route(url, async (route) => {
      if (released) await route.continue();
      else held.push(route);
    });
    return async () => {
      released = true;
      await Promise.all(held.map((r) => r.continue()));
    };
  }

  it('every frame from navigation on is the loading screen or the finished world', async () => {
    await withPage(async (page) => {
      await page.addInitScript(`(() => {
        const look = ${look.toString()};
        const seen = (window.__seen = []);
        const sample = () => {
          if (document.getElementById('controls')) seen.push(look());
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      })()`);
      await go(page);
      await lifted(page);
      await page.waitForTimeout(1000);
      const seen = await page.evaluate(() => (window as unknown as { __seen: Seen[] }).__seen);
      expect(seen[0]!.loading).toBe(true);
      expect(seen.at(-1)!.loading).toBe(false);
      expect([...new Set(seen.flatMap((s) => s.leaks))]).toEqual([]);
    });
  });

  it('shows the loading screen before any script has run', async () => {
    await withPage(async (page) => {
      await hold(page, /\.js$/);
      await go(page);
      await page.locator('#loading').waitFor({ timeout: 30_000 });
      expect(await page.evaluate(look)).toEqual({ loading: true, text: expect.stringContaining('Loading'), leaks: [] });
    });
  });

  it('stays while the art is missing though the sim is live, then lifts', async () => {
    await withPage(async (page) => {
      const release = await hold(page, /manifest\.json$/);
      await go(page);
      await simLive(page);
      await page.waitForTimeout(1500);
      expect(await page.evaluate(look)).toMatchObject({ loading: true, leaks: [] });
      await release();
      await lifted(page);
      expect(await page.evaluate(look)).toMatchObject({ loading: false, leaks: [] });
    });
  });

  it('says so, rather than drawing placeholders, when the art cannot be loaded', async () => {
    await withPage(async (page) => {
      await page.route(/manifest\.json$/, (route) => route.fulfill({ status: 500, body: '' }));
      await go(page);
      await page.getByText('could not').waitFor({ timeout: 60_000 });
      expect(await page.evaluate(look)).toMatchObject({ loading: true, leaks: [] });
    });
  });

  it('says so when the manifest loads but none of its pictures do', async () => {
    await withPage(async (page) => {
      await page.route(/\.png$/, (route) => route.fulfill({ status: 404, body: '' }));
      await go(page);
      // Either outcome ends the wait, so lifting over placeholders fails fast.
      await page.waitForFunction(
        () =>
          !document.body.hasAttribute('data-loading') ||
          document.getElementById('loading-text')!.textContent!.includes('could not'),
        undefined,
        { timeout: 120_000 },
      );
      expect(await page.evaluate(look)).toMatchObject({
        loading: true,
        text: expect.stringContaining('art could not'),
        leaks: [],
      });
    });
  });

  it('says so, rather than loading forever, when the sim cannot start', async () => {
    await withPage(async (page) => {
      await page.addInitScript(() => {
        window.Worker = class {
          constructor() {
            throw new Error('no workers here');
          }
        } as unknown as typeof Worker;
      });
      await go(page);
      await page.getByText('could not').waitFor({ timeout: 60_000 });
      expect(await page.evaluate(look)).toMatchObject({ loading: true, leaks: [] });
    });
  });
});
