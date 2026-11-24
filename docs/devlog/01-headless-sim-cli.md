# Devlog 01 — Headless sim CLI (`npm run sim`)

**What:** Implemented board task 05, "Headless CLI `npm run sim` with yearly summary and CSV output" (BRIEF.md Step 0 / M0). Added a deterministic settlement model on top of the existing ECS + per-system PRNG + fixed clock, a headless CLI entrypoint, and wired it into the worker boundary.

**Files:**
- `src/sim/settlement.ts` — `Settlement` class: population, food stock, births, deaths. One seeded `Xoshiro128StarStar` stream drives all randomness; fixed tick (1 tick = 1 game minute, never skipped); all tuning read from `data/sim.json`. Harvests once per year (first day of winter) with a seed-dependent yield. Exports `SettlementRecord` / `SettlementSnapshot` types.
- `src/sim/cli.ts` — `npm run sim -- --seed <n> --years <n>`: runs the settlement headless (no renderer), prints a yearly summary (population, births, deaths, food), writes `out/sim_<seed>_<years>.csv` (header + one row per year).
- `src/worker/index.ts` — now owns the `Settlement`; `init(seed)` creates it, `tick()` advances it, `yearlyRecords()` exposes completed yearly records. Backward compatible with existing worker tests.
- `tests/sim/settlement.test.ts` — non-tautological: one record per year, population/births/deaths/food present and non-negative, deterministic across repeated runs, diverges across seeds, fixed clock (1 tick, year 0).
- `data/sim.json` / `data/sim.d.ts` — added `settlement` tuning block (starting population/food, consumption, harvest, birth/death/winter-death chances).
- `package.json` — added `sim` script (`tsx src/sim/cli.ts`) and devDependency `tsx` + `@types/node` (CLI uses `node:fs`/`node:path`/`process`).
- `.gitignore` — ignore generated `out/`.
- `docs/devlog/01-headless-sim-cli.md` — this entry.

**Measured:**
- `npm run sim -- --seed 7 --years 2` prints a yearly summary and creates `out/sim_seed7_years2.csv` with header + one row per year (population 8→7, food 834→712).
- Determinism: same seed (7) twice → byte-identical CSV; different seeds (7 vs 3) → diverge.
- `npx vitest run`: 23/23 pass (incl. new 5 settlement tests).
- `npx tsc --noEmit`: clean.
- `npx -y github:sizzlorox/wololo verify`: PASS (banished-docs-exists).
- `npx -y github:sizzlorox/wololo gate`: PASS, safe to merge.

**Known issues:** settlement is an aggregate M0 model (villagers are not yet individual ECS entities); no town board, jobs, or construction yet — those come in later milestones.
