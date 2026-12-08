import { cpSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin, type ResolvedConfig } from 'vite';

/**
 * Ship the art in the production build: copy assets/ to <outDir>/assets/.
 * The renderer fetches assets/manifest.json at runtime and the manifest names
 * its PNGs as assets/... paths, so they must sit at the same paths in dist/
 * as in the dev server (which serves the project root). Not publicDir: that
 * would flatten assets/ into the dist root and break those paths.
 * Verified by tests/build-assets.test.ts (build, vite preview, 0 placeholders).
 */
function copyArtAssets(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'hollowmere:copy-art-assets',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    closeBundle() {
      const from = resolve(config.root, 'assets');
      const to = resolve(config.root, config.build.outDir, 'assets');
      cpSync(from, to, { recursive: true });
    },
  };
}

export default defineConfig({
  root: '.',
  base: '/',
  plugins: [copyArtAssets()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
  },
});
