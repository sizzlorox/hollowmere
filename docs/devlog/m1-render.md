# Devlog M1 — Isometric placeholder rendering (PixiJS v8)

**What:** Implemented the M1 rendering milestone: a 2:1 dimetric isometric renderer in PixiJS v8 for the procedurally generated 256x256 world.

**Files added/changed:**
- `src/renderer/iso.ts` — pure projection math: `worldToScreen`, `screenToWorld`, `depthKey` (layer→y→x sorting), `visibleTileRange` for frustum culling.
- `src/renderer/camera.ts` — `Camera`: pan/zoom at integer pixel scales (clamped 1–8), `toScreen`/`toWorld`, integer-pixel snapping, focus/follow.
- `src/renderer/atlas.ts` — `buildPlaceholderAtlas`: one 512x512 canvas with nearest-neighbour filtering, sliced into shared-frame PixiJS textures (grass/dirt/water/stone floors, cliff sides, slope, tree/animal/villager/building markers) so all placeholders batch on a single base texture.
- `src/renderer/Renderer.ts` — renderer class: visible-chunk culling, sprite pooling, depth sorting via `Container.sortChildren` + `zIndex`, click-to-inspect (highlight + follow), follow mode (`F`), drag-to-pan, wheel-to-zoom, overlay HUD. Never mutates sim state.
- `src/renderer/index.ts` — main-thread entry: constructs `Renderer` and awaits `init()`.
- `index.html` — added inline SVG favicon to eliminate a `favicon.ico` 404 console error.
- `tests/renderer/iso.test.ts` / `tests/renderer/camera.test.ts` — TDD unit tests for projection, depth ordering, camera round-trip, integer snap, zoom clamping (12 tests).

**Rendering behaviour:**
- 64x32 diamond floor tiles, coloured by terrain (grass/dirt/water).
- Cliff sides drawn where a tile is higher than an orthogonal neighbour (elevation tiles).
- Coloured isometric placeholders for trees, animals, villagers, buildings.
- Depth sort by world foot position (y, then x, then layer).
- Camera pan + integer-scale zoom with nearest-neighbour filtering; integer-pixel snapped positions.
- Click to inspect and follow mode; arrow keys to pan.
- Render only visible chunks; sprite pool + batching over one texture atlas.

**Verification:**
- `npx tsc --noEmit` clean.
- `npm test`: 148/148 pass (incl. 12 new renderer tests).
- `npx vite build`: exits 0.
- `npx -y github:sizzlorox/wololo gate`: PASS, safe to merge.
- Ran the dev server under Edge headless, captured `docs/devlog/m1-render.png` (screenshot of the running placeholder world); zero console errors.

**Known issues:** placeholder art only (coloured diamonds) until the PixelLab asset set arrives; elevation is cosmetic (no gameplay effect yet); no entities from the simulation are rendered yet (placement is deterministic pseudo-random from the seed). Those come in later milestones.
