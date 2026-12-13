import { describe, expect, it } from 'vitest';
import config, { viteCacheDir } from '../vite.config';

// Worktrees link node_modules to the main checkout. Vite's default cache
// (node_modules/.vite) is then shared by every worktree's dev server, and one
// server re-optimizing pixi breaks another's page with a 504 on its chunks.
// The gate also starts several dev servers in one checkout (one per port).
describe('vite config', () => {
  it('keeps the deps cache out of the shared node_modules', () => {
    const cacheDir = (config as { cacheDir?: string }).cacheDir;
    expect(cacheDir).toBeTruthy();
    expect(cacheDir!.replace(/\\/g, '/')).not.toMatch(/(^|\/)node_modules(\/|$)/);
  });

  it('gives each dev server port its own cache', () => {
    const a = viteCacheDir(['node', 'vite', '--port', '5199', '--strictPort']);
    const b = viteCacheDir(['node', 'vite', '--port=5198']);
    const plain = viteCacheDir(['node', 'vite']);
    expect(a).not.toBe(b);
    expect(a).not.toBe(plain);
    for (const dir of [a, b, plain]) expect(dir).not.toMatch(/node_modules/);
  });
});
