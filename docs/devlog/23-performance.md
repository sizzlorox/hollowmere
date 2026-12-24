# 23 — M8 performance: 500 villagers at 60 fps, a headless year under 10 s

BRIEF M8 acceptance: *500 villagers 60 fps on mid-range hardware, and 1 game-year headless in
under 10 s*; rendering: *render only visible chunks, sprite batching and texture atlases*.

The older `m8.md` claimed both targets were met (0.305 s per year, 0.625 ms per frame). They
were not: on this machine a headless year took **19.0 s**, and the in-browser bench did not
exist. The numbers below are measured, and the commands that produce them are listed.

## Hardware

- CPU: Intel Core i7-13700K. The build agent gets **1 core** (the OS reports 4 to the agent;
  the rest belong to the person).
- GPU: NVIDIA GeForce RTX 4090 (ANGLE / Direct3D 11), and SwiftShader software GL for the
  default screenshot runs.
- RAM 64 GB, Windows 11, Node 24.12, Chromium from Playwright 1.65 (headless).

This is not mid-range hardware, so the margins below matter more than the raw rates.

## Headless year

`npm run sim -- --seed 42 --years 1` (wall clock including tsx start-up and worldgen):

| | wall | tick loop |
|---|---|---|
| before | 18.97 s | 17.8 s |
| after | **6.0 s** | 4.9 s (esbuild bundle), 5.5 s wall / 6.1 s CPU inside vitest |

The end-of-year state hash (`sha256(JSON.stringify(getState()))`) is the same before and after
every change: `4df2a37cf1669196` for one year, `1ff5f3ba1b83f5fe` for a quarter. All the work
went into doing the same thing faster, not into simulating less. The M0 determinism test passes.

Where the 13 s went (CPU profile of an esbuild bundle, seed 42):

1. **GOAP planner, 4.5 s.** Every successor state was serialised in full for the visited
   set. Keys are now built from the fields that differ from the start state
   (`planner.ts StateKeys`). This is exact: field forms are unambiguous JSON, so equal keys
   mean equal states. On top of that, `settlement.ts planMind` memoises villager plans by the
   18 facts the villager actions and goals read. `tests/sim/mind-plan-memo.test.ts` checks
   the memo against the uncached planner on 1,500 independently drawn start states × 9
   goals. It caught a dropped fact when I removed one on purpose.
2. **Council site scoring, 3 s.** Every candidate tile built six reason strings and re-parsed
   every road key. The search now scores without reasons (`reasons?.push` skips evaluating
   the strings) and parses the roads once.
3. **ECS queries, 1.5 s.** A dozen systems re-ran the same villager queries every tick.
   `World.query` now reuses its result until a component is added or removed or an entity is
   destroyed. The result is frozen, so a caller cannot corrupt it for the next caller
   (`tests/sim/ecs-query-cache.test.ts`).
4. **Mind system per tick.** It built a stocks copy and a closure set on every tick even when
   no villager was due to think (most ticks). Skill decay no longer rewrites skills that are
   already at the floor.

### Regression after the M4-M6 merge, and its fix

Merging the M4-M6 acceptance work (hay, workshop stock targets) put the year back to
**11.2 s CPU**, and `tests/perf.test.ts` failed, which is its job. Profile: 4.9 s of the 10 s
tick loop was in `economy.ts stockTarget`. It cached the targets correctly, but it built its
cache key by joining the whole building-count map into a string, for every recipe on every
tick (13 recipes × 518,400 ticks). The key is now a number, `buildingsVersion`, that goes up
only when a building count changes (`addBuilding`, `setBuildingCounts` on a real change,
`setState`), plus the population.

| | tick loop (esbuild bundle) | `npm run sim` wall | perf test CPU |
|---|---|---|---|
| after the merge | 9.87 s | — | 11.17 s (fail) |
| fixed | **4.64 s** | **5.5 s** | **6.70 s** |

State hash for one year of seed 42 is the same before and after the fix: `8f0862b0e78c64a8`.
It differs from the `4df2a37…` above because M4-M6 changed the simulation itself.
`tests/sim/economy-sources.test.ts` "a new downstream workshop raises the stock target at
once" covers the cache: a mill alone stops at the 20-unit floor. Once a bakery stands, the mill
must work flour up to months of bread demand. With the version bump removed from
`setBuildingCounts`, it fails (flour stays at 20.8).

`tests/perf.test.ts` runs one year of seed 42 and fails above **10 s of CPU time**. It
measures CPU time, not wall time, because the merge gate runs test files side by side on
shared cores. Margin: 6.1 s on this core leaves about 1.6× for a slower CI core. Against the
pre-change code the test fails (measured 17.97 s).

### Margin under load, after the M3 growth and movement merges

The M3 growth (migrants become villagers) and movement merges put the year at 7.6 s CPU
alone, and in the merge gate, sharing the 4 capped cores, the test measured 10-14 s and
failed. Process CPU time is not immune to contention: three year runs side by side cost
about 1.5× the CPU of one alone. No hot spot this time. An esbuild bundle profiled with
`--cpu-prof` was flat: about 15 systems each doing a little work per villager every game
minute. So the fix is many small cuts of work that changes nothing:

- **Worker tick**: one context per tick for the onTick hooks. It was built once per registered
  system (9), with or without a hook, every minute.
- **Lifecycle**: the age and death passes run on a new day, or when the ECS structure changed
  since the last pass (`World.structureVersion`: a villager arrived, was born or died).
  `ageYears` and the life stage are written only there and change only daily. Marriage
  pairing is skipped when fewer than two are free (no draw is made then either).
- **Movement**: villagers per tile in a flat array stamped per tick, filled only on the first
  step that needs it (most ticks nobody steps), instead of a map cleared and refilled.
- **Skills**: decay reads the seven skills by name, not `levels[skill]` under a changing key
  (`DECAYED_SKILLS` fails to compile if a `SkillId` is added without it); practice reads and
  writes each field once.
- **Needs**: tuning read once, one inputs record refilled per villager, home occupancy
  counted into a reused array.
- **Settlement**: the context's four callbacks made once, not per tick; the home-rebalance
  key is two numbers, not a string built every tick.
- **Economy**: the recipes with a building are listed once per building-count change
  (`buildingsVersion`), not looked up for all 13 recipes every minute.
- **Construction**: the materials pile is looked up only by the states that use it.

The simulation is unchanged, bit for bit: the state hash of seed 42 is the same as before at
every 90 days for 8 years (final `414e6cbe3a145e76`), and seeds 0-7 match at every 90 days for
3 years. The first attempt was not: recording the ECS version after births meant a child born
mid-day started ageing a day late, and seed 42 drew different conception rolls from day 826.
The hash comparison caught it; `tests/sim/per-tick-shortcuts.test.ts` now pins that case and
the other edges (a newcomer mid-day, all seven skills, a lost workshop, off-grid tiles).

| one year, seed 42 (CPU) | before | after |
|---|---|---|
| esbuild bundle, alone | 6.38 s | **4.42 s** (−31 %) |
| `tests/perf.test.ts`, alone (A/B, same machine state) | 7.03 s | **5.32 s** (−24 %) |
| `tests/perf.test.ts`, 3 other year runs on the 4 cores | 9.50 s | **7.72 s** |
| 8 years, seed 42, 2 runs side by side | 92.0 s | **58.3 s** (−37 %) |
| `npm run balance -- --seeds 8 --years 25 --jobs 4` (wall) | 1483 s | **853 s** (−42 %) |

That balance report is identical before and after, line for line: M2 PASS (8/8, 7/8 lost
nobody in year one), M3 PASS (8/8 reach 40, median year 7, 4151/4151 reasons), M4 PASS 8/8
(judged at year 25), M5 FAIL 7/8, M6 disasters PASS 10/10, M6 collapse FAIL (0 and 0). M2,
M3 and the M6 disaster verdicts match doc 29's 8 x 50 run. At 25 years M5 fails on seed 7
(leather judged unbounded), where at 50 years it failed on seed 3 (food). The judgement
depends on the run's length, and the unchanged code gives the same report.

The gain is smaller inside vitest. Its module transform turns every imported binding into a
getter on a module object, which these shortcuts do not touch.

## 500 villagers in the browser

`?bench=500` (dev builds only; `url-params.ts`, `bootstrap.ts`) founds the world with 500
settlers through the existing `init(seed, { settlers })` and adds the fps counter
(`systems/fps.ts`: overlay line plus `window.Hollowmere.fps()`/`fpsReset()`). The bench
world has 500 villagers, about 408 animals, 13,470 trees and the camp. That is 14,379
entities, well over the brief's 500 + 5,000. At zoom 1 about 600 villagers, animals and trees
are on screen at once.

Measured with `npm run screenshot -- --bench 500 --fps 30 [--gpu hardware] --out …`. The
script resets the counter and records the average over 30 s of live play at 1× speed.
`--gpu hardware` turns off vsync and the frame cap, so the rate shows headroom rather than
the 60 Hz ceiling:

| run | before | after |
|---|---|---|
| GPU (RTX 4090), uncapped | 92.5 fps avg | **327.2 fps avg** (worst frame 18 ms) |
| GPU, vsync on | — | 59.7 fps (179 frames / 3 s) |
| SwiftShader software GL, 1 shared core | 39.7 fps | 36.1 fps |
| sprites per frame | 3,335 | 2,272 |
| floor tiles per frame | 2,304 | 1,241 |
| main-thread time per frame | ~10.8 ms | **~3.1 ms** |

Screenshot of the measured run: `23-bench-500.png`.

SwiftShader rasterises every pixel on the CPU, on the agent's one core. Its rate is set by
filling a 1280×720 screen of overlapping sprites, not by anything in our code, and it did not
move. It is the "works anywhere" path for screenshots, not mid-range hardware. What carries
over to a mid-range machine is main-thread time. 3.1 ms per frame against a 16.7 ms budget
leaves about 5× for a slower CPU. The GPU side is 29 draw calls per frame.

Where the frame went (Chromium CPU profile, 10 s of the bench):

1. **Terrain autotiling, ~70 % of the frame.** Corner grounds, terraces and roads
   (`terrain-tiles.ts pickTerrain`) were recomputed for every visible tile every frame.
   `culling.ts` cuts the map into 16×16 chunks. `frame-cache.ts` keeps each chunk's floor
   until something it reads changes: world, art, season, snow line, field tiles or road
   tiles. Fields and roads are compared by content, because every sim state brings new
   objects.
2. **Culling to the diamond.** The camera's tile range is a box around a screen rectangle,
   and that rectangle is a diamond in tile space, so half the box was off screen.
   `tileOnScreen` keeps a tile only when its sprite can reach the screen. The test compares
   it against the real sprite boxes (art, placeholder, cliff sides) for 20,000 random
   feet / zooms / viewports. Floor sprites dropped from 2,304 to 1,241.
3. **Entities by chunk.** `EntityChunks` buckets the 14k entities once per state instead of
   scanning them all every frame. It returns them in list order, so ties draw in the same
   order as before.
4. **Art key resolution.** The fallback chain was rebuilt for every entity every frame. It is
   now memoised per manifest (`art.ts`), since manifest entries never change.
5. **Snapshot diffs.** The worker posted full villager and animal lists up to 60 times a
   second (about 170 KB per message at 500 villagers). The render stream now sends them as
   diffs: changed entries only, plus the id order only when membership changes
   (`render-state.ts StreamEncoder`/`StreamDecoder`). Full packets are sent on init, load
   and fast-forward. `tests/worker/render-stream.test.ts` decodes 400 ticks of a live
   60-villager town and gets back exactly the states the worker built, at under half the
   bytes.

Sprites were already pooled (`systems/frame-render.ts`), and the placeholder atlas is
already one texture.

**Not done: runtime packing of the PixelLab sheets into atlases.** I measured before building
it. The bench draws 2,272 sprites in **29 WebGL draw calls** per frame, because Pixi v8
batches up to 16 textures per draw. Packing the 539 PNGs would save at most about 25 cheap
draw calls on a frame whose cost is on the main thread. The step to revisit is offline
packing in the art pipeline, if a weak GPU ever shows draw calls in a profile.

I checked PixelLab's own packing before ruling out the offline route (`search_help` on
`export_asset`). Its `spritesheet` format is "one packed sheet + layout JSON" per character or
object. That is the layout our manifest sheets already have: one texture per asset. So
PixelLab export cannot merge sheets across assets. A cross-asset atlas would have to be packed
locally from the downloaded sheets, which is the offline step named above. Today's draw-call
count does not justify it.

## 2026-12-24: the year crept back up

The merge gate failed at 6394 of 6250 units. No single commit did it: seed 42's year cost
10.1 s of CPU on 2026-12-21 and 13.0 s now, as features landed and the town grew from 12 to
16 people by the end of the year. The profile was flat, so the fix is many small ones, all with the simulation
unchanged (a hash over the monthly villager records and the final town state is the same for
seed 42 and 7 over one year and seed 3 over three):

- the haul system sorts out the jobs still under way once a tick (`haul-under-way.ts`)
- skill decay reads its tuning once (`skill-decay.ts`)
- systems that read one component of every villager take `World.column`
- residents per home are counted only in the hours families are home
- the council's site search builds no string keys per tile
- the worker builds a day/month context only when the day or month turns

In vitest the year went from about 5500-5800 units to about 5200.

Still open: on a busy machine the same code read anywhere from 4856 to 6601. Calibrating every
500 ticks instead of 2000 leaves the quiet mean where it is (5195 against 5178) and takes four
times the samples. That edits a gate step, so it waits in the queue for a person to approve.

## Commands

```
npm run sim -- --seed 42 --years 1                 # headless year, wall time
npx vitest run tests/perf.test.ts                  # fails above 10 s CPU
npx vitest run tests/renderer/culling.test.ts      # chunk culling, cache, on-screen test
npm run screenshot -- --bench 500 --fps 30 --gpu hardware --out docs/devlog/23-bench-500.png
npm run screenshot -- --bench 500 --fps 30 --out out/bench-sw.png   # software GL
```
