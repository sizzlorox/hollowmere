import { defineConfig } from 'vite';

export default defineConfig({
  root: '.',
  // relative, so the build also runs from a subpath (GitHub Pages serves it at /hollowmere/)
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
  },
  server: {
    port: 5173,
  },
});
