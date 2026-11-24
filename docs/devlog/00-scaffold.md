# Devlog 00 — Repo scaffold

**What:** scaffolded the Hollowmere repo per BRIEF.md tech stack and the board task "Scaffold repo: Vite, PixiJS v8, TypeScript, Vitest, directory layout".

**Files:**
- `package.json` — pinned exact versions: `typescript 5.6.3`, `vite 6.4.6`, `pixi.js 8.23.0`, `vitest 2.1.9`. Scripts: `dev`, `build`, `typecheck` (`tsc --noEmit`), `test`.
- `tsconfig.json` — strict mode, `lib` includes DOM for renderer/UI; `resolveJsonModule`, `noUnusedLocals`, `noUnusedParameters`.
- `src/sim/tsconfig.json` — extends root but `lib` is `ES2022` only (no DOM), proving simulation code has no DOM/browser dependencies.
- `vite.config.ts`, `vitest.config.ts` — Vite 6 app, Vitest 2 in Node environment.
- `src/sim/config.ts` / `data/sim.json` — tuning lives in data files; calendar constants (1440 ticks/day, 30 days/month, 12 months/year, 518400 ticks/year) are computed from the data file.
- `src/worker/index.ts`, `src/renderer/index.ts`, `src/ui/index.ts` — thread boundary placeholders; renderer imports PixiJS v8 only.
- `tests/sim/config.test.ts` — non-tautological test pinning calendar constants and the data-file shape.
- `index.html`, `.gitignore`, `assets/manifest.json`, `docs/devlog/`.

**Measured:** `npm install` + `npx tsc --noEmit` exits 0; `npx vitest run` passes; `npm run build` (vite build + typecheck) exits 0. `docs/notes/banished.md` (verify gate) still present.

**Known issues:** none. Simulation engine, ECS, PRNG, worker messaging, and rendering are not implemented yet (later milestones).
