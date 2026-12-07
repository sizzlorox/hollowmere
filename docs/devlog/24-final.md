# 24 — Final evidence: every BRIEF milestone criterion

Each acceptance criterion in BRIEF.md ("Milestones and acceptance criteria"), with its
verdict and the evidence it rests on. M0 to M6 were measured in
[21-acceptance-m0-m3.md](21-acceptance-m0-m3.md) and
[22-acceptance-m4-m6.md](22-acceptance-m4-m6.md); I did not re-run them here (see "Runs").
M7 and M8 were measured in this step: [season-shots.md](season-shots.md) explains the
screenshot set and the provenance audit, and [23-performance.md](23-performance.md) holds
the performance work.

## Results

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| M0: same seed, identical state hash after 10,000 ticks in the browser worker and Node | **PASS** | 21, `tests/determinism.test.ts` (Node, worker bundle, Node vs worker, seed sensitivity) |
| M1: 20 years with no settlers, plausible forest and animal cycles (chart) | **PASS** (after tuning) | 21, `npm run balance -- --m1 --seeds 50 --years 20`, chart [m1-cycles.svg](m1-cycles.svg) |
| M2: 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | **PASS** (100.0% of 50) | 21; no regression at 6 × 10 in 22 |
| M3: >= 60% of 50 seeds reach 40+ people within 15 years | **PASS** (98.0% of 50) | 21; no regression at 6 × 10 in 22 |
| M3: every council decision has a logged reason | **PASS** (3086 of 3086) | 21; 474/474 at 6 × 10 in 22 |
| M4: plausible age pyramid, life expectancy, 3+ generations by year 40 | **PASS** (1 seed) | 22, `out/final-1x40.txt`: 4 living generations, life expectancy 35.4 y |
| M5: every chain exercised in 30 years, no resource stuck at zero or unbounded | **PASS on 4 of 6 seeds** (needs all) | 22, `out/final-6x10.txt`: wool/cloth/leather/hide stuck at zero in 1 seed, clothing in 2, food unbounded in 1 |
| M6: each disaster occurs naturally across 50 seeds × 50 years | **9 of 10** at 6 × 10 | 22: famine 0 (food never below 1314 kg vs a 400 kg threshold) |
| M6: some towns collapse and some recover | **not evidenced** | 22: 0 collapsed, 0 recovered at 6 × 10 |
| M7: screenshot set across all four seasons | **PASS** | `npm run season-shots`, exit 0: [spring](24-seasons/season-spring.png), [summer](24-seasons/season-summer.png), [autumn](24-seasons/season-autumn.png), [winter](24-seasons/season-winter.png), plus [night](24-seasons/night.png) and [a villager at work](24-seasons/villagers-working.png) |
| M7: no placeholders left | **PASS** (0 in 10 of 10 frames, after fallbacks) | season-shots table below; the check fails with 3 placeholders when the animal art is removed. Fallbacks still stand in for art never generated: bugs 4 and 5 |
| M7: art comes from PixelLab (art pipeline) | **PASS** (625 of 625 ids traced) | `npm run audit-provenance`: 364 in [art-budget.md](art-budget.md), 261 more in PixelLab tool calls in the session transcripts; `npm run validate-art` passes (624 assets) |
| M8: inspector, chronicle, charts, overlays, follow camera | **PASS** (each drawn) | [inspector](24-seasons/panel-inspector.png), [chronicle](24-seasons/panel-chronicle.png), [statistics](24-seasons/panel-statistics.png), [fertility overlay](24-seasons/panel-overlay-fertility.png); follow and selection centre the camera ([villagers-working](24-seasons/villagers-working.png)). Bugs 1 and 3 are visible in these frames |
| M8: 500 villagers at 60 fps on mid-range hardware | **PASS on a high-end GPU; not evidenced on mid-range** | this step: `npm run screenshot -- --bench 500 --fps 10 --gpu hardware`: **321.0 fps** average, worst frame 14 ms, RTX 4090 ([bench-500.png](24-seasons/bench-500.png)). Software GL on 1 shared core: 36.1 fps (23). No mid-range machine was measured |
| M8: 1 game-year headless in under 10 s | **PASS** | this step: `npm run sim -- --seed 42 --years 1`, **6.5 s** wall including tsx start-up; 23: 6.0 s wall, 4.9 s tick loop |

## The season-shots run

`npm run season-shots`, full run, 1 min 49 s, exit 0:

```
season-shots: frame | placeholders
  season-spring              0
  season-summer              0
  season-autumn              0
  season-winter              0
  night                      0
  villagers-working          0
  panel-inspector            0
  panel-chronicle            0
  panel-statistics           0
  panel-overlay-fertility    0
season-shots: PASS, 10 frames in docs/devlog/24-seasons, zero placeholders
```

I looked at every frame. All four seasons are clearly different (green grass with pines;
autumn ochre; winter snow with snow-laden pines and a winter road). Buildings sit on their
tiles at every stage, and none is a placeholder. The bugs below are what is still wrong.
None of them can be fixed by regenerating art within the budget rules: the ledger is at
404.5 generations, 4.5 above the 400 floor (art-budget.md, stop rule 3), so no PixelLab
batch was run in this step. Each bug is queued.

## Bugs found

1. **The chronicle dates founder deaths decades in the future.** "Y39 M4 Gareth dies
   (disease) aged 38" sits at the top of every chronicle frame. It is already there on
   day 135. `deathTick()` (`src/ui/inspector.ts`) is `bornTick + ageDays × ticksPerDay`, and
   founders have `bornTick` 0 with an adult `ageDays`. The sim should record the death tick.
2. **From year 1, no villager is seen out at work.** At day 495, 10:00 and 12:00, no villager
   sprite is visible in town at zoom 2. Villagers v0 to v7 all show Goal work, Plan "work at
   job", Work: none, and their skills sit at 0.00 or 1.00 after 1.4 years. On day 135
   villagers are out working, so the close-up is from year 0.
3. **The speed bar covers the statistics panel**, hiding the Age pyramid and Food chart
   titles ([panel-statistics.png](24-seasons/panel-statistics.png)). The HUD line at the
   top runs under the Inspector box in every frame.
4. **The winter town shows storm-damaged roofs without snow, and no chimney smoke** at
   −4.9 °C ([season-winter.png](24-seasons/season-winter.png)). damaged/Winter art was
   priced but never generated (art-budget.md row "Buildings A: not generated"), so it falls
   back to damaged/Summer.
5. **Fallbacks hide missing stages.** Every tree on seed 42 is a pine, and removing all of
   `trees.json` still draws 0 placeholders, because `tree/pine/mature/Summer` from the slice
   covers every stage and season. The placeholder count proves no entity is drawn without
   art. It does not prove every stage and season has its own art.
6. **Statistics oddities:** mood is flat at 50% for 18 months, the wildlife chart totals 96
   against the HUD's 332 animals, and the night frame has no lit windows.

## Runs

- `npm run season-shots` (10 frames, 1 min 49 s) and `npm run audit-provenance`, both full.
- Bench: 10 s at `--gpu hardware`, not 30 s as in 23; both runs agree (321.0 vs 327.2 fps).
- M0 to M6 were not re-run. Their full runs are minutes to hours, this step changed no sim
  code, and the merge gate runs the test suite. Their verdicts are carried over from 21 and
  22 as they stand, including the M5 and M6 gaps.
