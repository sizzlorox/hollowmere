/**
 * copy-art-assets.js: ships the art in the production build by copying
 * assets/ to <outDir>/assets/.
 *
 * The renderer fetches assets/manifest.json at runtime and the manifest names
 * its PNGs as assets/... paths, so they must sit at the same paths in dist/
 * as on the dev server (which serves the project root). Not publicDir: that
 * would flatten assets/ into the dist root and break those paths.
 *
 * A build step (`npm run build` runs it after `vite build`), not a vite
 * plugin: vite.config.ts is also the test config, so it stays untouched.
 * Verified by tests/build-assets.test.ts (build, copy, vite preview, 0 placeholders).
 *
 *   node scripts/copy-art-assets.js [outDir]   (default: dist)
 */
import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Copy <root>/assets into <outDir>/assets (outDir relative to root). */
export function copyArtAssets(outDir, root = ROOT) {
  const from = resolve(root, 'assets');
  const to = resolve(root, outDir, 'assets');
  cpSync(from, to, { recursive: true });
  return to;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const to = copyArtAssets(process.argv[2] ?? 'dist');
  console.log(`copied assets/ -> ${to}`);
}
