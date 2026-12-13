import { defineConfig } from 'vite';

// Worktrees link node_modules to the main checkout, so the default
// node_modules/.vite cache is shared: one worktree's dev server re-optimizing
// pixi rewrites the hashed chunks another server's page is loading, and that
// page gets a 504 for WebGLRenderer-*.js. The gate also runs several dev
// servers in one checkout, so keep one cache per checkout and per port.
export function viteCacheDir(argv: readonly string[]): string {
  let port = 'default';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--port' && argv[i + 1]) port = argv[i + 1]!;
    else if (arg.startsWith('--port=')) port = arg.slice('--port='.length);
  }
  return `.vite-cache/${port}`;
}

export default defineConfig({
  root: '.',
  base: '/',
  cacheDir: viteCacheDir(process.argv),
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
  },
});
