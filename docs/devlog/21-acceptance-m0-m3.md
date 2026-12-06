# 21 — Acceptance evidence, M0 to M3

Each BRIEF milestone M0 to M3, checked against its acceptance line. Every check lists
the command and the numbers it printed. Tuning lives only in `data/sim.json`: no
outcome is scripted and no number is hard-coded in the sim.

| Milestone | Criterion (BRIEF) | Result |
|---|---|---|
| M0 | identical state hash after 10,000 ticks in the browser worker and in Node | **PASS** |
| M1 | 20 years, no settlers: plausible forest and animal population cycles | **PASS** (after tuning) |
| M2 | 8 settlers with the camp survive the first winter in >= 70% of 50 seeds | M2_RESULT |
| M3 | >= 60% of 50 seeds reach 40+ people within 15 years; every council decision has a logged reason | M3_RESULT |

## M0: determinism

```
npx vitest run tests/determinism.test.ts
```

The test runs seed 42 for 10,000 ticks in Node, and again in the real worker source
bundled by esbuild into an isolated VM realm, then hashes the full `getState()` of each.

```
✓ is deterministic in Node: same seed gives the same hash across runs        2.8 s
✓ is deterministic in the worker bundle: same seed gives the same hash        17.8 s
✓ agrees between Node and the worker bundle                                    9.2 s
✓ is sensitive to the seed: a different seed produces a different hash        1.4 s
Tests 4 passed (4)
```

The last test checks that the hash actually depends on the seed. Without it, a hash that
ignored the world would pass the other three.

## M1: ecology cycles with no settlers

```
npm run balance -- --m1 --seeds 50 --years 20 --svg docs/devlog/m1-cycles.svg
```

`runEcologyBaseline` (in `src/sim/balance-report.ts`) steps climate and ecology day by day,
in the same order the worker uses, with no settlement, and takes a sample at the end of each month.
`judgeM1` decides whether a seed is plausible. The rules are about measurement, not tuning:

- every animal series must swing by at least 10% of its mean, must not sit at its cap
  for more than half the run, and must show at least 2 peaks in its annual means. A
  missing second peak is a soft failure, and up to 10% of seeds may have one.
- the forest must keep at least 25% of its start and must settle: it may drift by no
  more than 2% a year over the final 5 years.

Chart for seed 0: [m1-cycles.svg](m1-cycles.svg).

### Before: tree crowding hard-coded at `> 4` neighbours

The crowding rule in `src/sim/ecology-trees.ts` killed a tree when more than 4 trees stood
within `seedMaxDistance` (2), which is a 5x5 neighbourhood of 25 tiles. That is far below
`maxForestDensity` (0.6, about 15 of 25), so a forest of normal density kept thinning
for the whole run:

```
npx tsx out/m1-before.ts 4 10      # scratch: crowdingNeighbours forced to 4, 10 seeds
FAIL trees: 14194 -> 9382 (min 9382, max 18672), final-5-year drift 2.6%/year
M1 cycles: FAIL 0/10 seeds plausible on every series; 10 hard failure(s) (need 0)
```

### Fix: the threshold moves to `data/sim.json`, as `ecology.tree.crowdingNeighbours = 12`

With the number in tuning data, crowding now only thins neighbourhoods denser than about
half the 5x5 area. That fits `maxForestDensity`. `tests/sim/ecology-trees.test.ts` pins
the rule: a tree survives at exactly the threshold and dies one above it.

### After

```
M1 cycles: PASS 48/50 seeds plausible on every series; 0 hard failure(s) (need 0),
           2 seed(s) with a species missing a second peak (allow <= 5)
```

The forest grows from the generated start and levels off. Prey and predators rise and
fall out of step with each other. Seed 0, month-end of each year:

| year | trees | rabbit | deer | boar | wolf |
|---:|---:|---:|---:|---:|---:|
| 1 | 19104 | 121 | 54 | 87 | 13 |
| 3 | 23757 | 322 | 94 | 113 | 11 |
| 4 | 24914 | 405 | 140 | 115 | 5 |
| 5 | 25357 | 109 | 48 | 90 | 14 |
| 9 | 25850 | 325 | 106 | 112 | 8 |
| 11 | 25905 | 90 | 50 | 84 | 15 |
| 15 | 26088 | 237 | 101 | 106 | 7 |
| 16 | 26074 | 96 | 71 | 84 | 15 |
| 20 | 26091 | 122 | 55 | 97 | 13 |

Wolves peak in the years right after the rabbit and deer peaks (years 4 to 5, 15 to 16).
That is the predator-prey lag the brief asks for. The two soft failures, seeds 18 and 42,
both come from boar showing only one peak in its annual means over 20 years.

## M2 and M3: settlers

```
npm run balance -- --seeds 50 --years 15 --jobs 4
```

One run measures both milestones. `survivedFirstWinter` is whether the settlement still
has people at the end of year 1, which covers the first winter. `yearReached40` is the
first year in which the population reaches 40. The reason audit counts council decisions
and the chronicle entries that carry a non-empty reason.

M23_BODY
