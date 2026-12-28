/**
 * The production build ships the art: `npm run build` runs `vite build`, then
 * scripts/copy-art-assets.js copies assets/ into dist/assets/, so the built
 * page's loadManifest() fetches the real manifest (not index.html) and every
 * sprite draws from a PNG.
 *
 * Builds into a temp dir with the project's vite.config.ts plus the same copy
 * step, serves it with `vite preview`, opens it in headless Chromium and
 * asserts the manifest parses and the live world draws with 0 placeholders.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build, preview, type PreviewServer } from 'vite';
import { chromium, type Browser } from 'playwright';
import { copyArtAssets } from '../scripts/copy-art-assets.js';

const outDir = mkdtempSync(join(tmpdir(), 'hollowmere-dist-'));
let server: PreviewServer | undefined;
let browser: Browser | undefined;
let base = '';

/** Every `file` path in a manifest (assets/…), recursively. */
function filesIn(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) for (const v of node) filesIn(v, out);
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'file' && typeof v === 'string') out.push(v);
      else filesIn(v, out);
    }
  }
  return out;
}

beforeAll(async () => {
  await build({ logLevel: 'error', build: { outDir, emptyOutDir: true } });
  copyArtAssets(outDir);
  server = await preview({ logLevel: 'error', build: { outDir }, preview: { port: 4173, strictPort: false } });
  base = server.resolvedUrls?.local[0] ?? '';
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
}, 240_000);

afterAll(async () => {
  await browser?.close();
  // PreviewServer.close() also drops keep-alive sockets; httpServer.close()
  // alone can wait on them past the default hook timeout under suite load.
  await server?.close();
  rmSync(outDir, { recursive: true, force: true });
}, 60_000);

describe('production build ships assets/', () => {
  it('npm run build runs the copy step into dist (postbuild) after vite build', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));
    expect(pkg.scripts.build).toMatch(/^vite build\b/);
    expect(pkg.scripts.postbuild).toBe('node scripts/copy-art-assets.js dist');
  });

  it('copies the manifest and every file it references into dist/assets/', () => {
    const manifestPath = join(outDir, 'assets', 'manifest.json');
    expect(existsSync(manifestPath), 'dist/assets/manifest.json').toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(manifest.version).toBe(1);
    const files = filesIn(manifest);
    expect(files.length).toBeGreaterThan(0);
    const missing = files.filter((f) => !existsSync(join(outDir, f)));
    expect(missing).toEqual([]);
  });

  it('serves the manifest as JSON from vite preview, not index.html', async () => {
    expect(base).not.toBe('');
    const res = await fetch(new URL('assets/manifest.json', base));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text.trimStart().startsWith('<')).toBe(false);
    expect(JSON.parse(text).version).toBe(1);
    const png = await fetch(new URL('assets/style/reference.png', base));
    expect(png.headers.get('content-type')).toMatch(/image\/png/);
  });

  it('the built page draws the live world with 0 placeholders', async () => {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    try {
      await page.goto(base, { timeout: 60_000 });
      await page.waitForFunction(
        () => {
          const h = (
            window as unknown as { Hollowmere?: { status?: () => { ready: boolean }; placeholderCount?: number } }
          ).Hollowmere;
          return h?.status?.().ready === true && typeof h.placeholderCount === 'number';
        },
        undefined,
        { timeout: 120_000, polling: 250 },
      );
      // Art loads asynchronously after the first frames: give it time to land,
      // then read the count of a frame drawn with art.
      const count = await page
        .waitForFunction(
          () => (window as unknown as { Hollowmere: { placeholderCount: number } }).Hollowmere.placeholderCount === 0,
          undefined,
          { timeout: 60_000, polling: 250 },
        )
        .then(() => 0)
        .catch(() =>
          page.evaluate(
            () => (window as unknown as { Hollowmere: { placeholderCount: number } }).Hollowmere.placeholderCount,
          ),
        );
      expect(count).toBe(0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 240_000);
});
