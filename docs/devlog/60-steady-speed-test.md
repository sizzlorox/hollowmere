# 60. A speed test that gives the same answer twice

`test-perf` failed at random: the same code scored anywhere from 4,586 to 6,628 units against a limit of 6,250.
Both suspects were guilty. The simulation had become about 30% slower, which used up the room under the limit,
and the measurement was unsteady enough to cross what was left.

The limit has not moved, and `tests/perf.test.ts` is unchanged.

## Why the score jumped

The score is the time of a simulated year divided by the time of a small fixed workload run in between. That
workload was only 0.34 s against about 7 s of simulation. When Windows gives the core to another process it does so
for about 15 ms at a time, so a few of those landing in the 0.34 s, or missing it, decided the score.

On a quiet machine none of this shows. Commit 5658840, five runs each:

| Run through | Scores |
| --- | --- |
| tsx | 5,391, 5,452, 5,395, 5,350, 5,250 |
| the gate's test (vitest) | 5,800, 6,075, 5,865, 6,151, 6,129 |

The two rows differ because vitest reads every imported name through a getter, about 20% of the measured cost.

The workload now runs ten times as often, after every 200 ticks, about 3.5 s in total.
`tests/perf/interrupted.test.ts` proves it on a virtual clock that takes the core away at random moments. Worst
errors over 40 runs of the same year:

| Core taken away | Before | After |
| --- | --- | --- |
| 10% of the time, 15 ms at a time | -18% to +12% | -4% to +7% |
| 30%, 15 ms | -20% to +18% | -7% to +6% |
| 30%, 30 ms | -21% to +42% | -10% to +9% |

It also checks that a year costing a quarter more always scores higher than one that does not. The old
measurement failed all four checks.

## What made the simulation slower

One seed-42 year per commit through tsx, three rounds. The machine was slower in the first.

| Commit | After | Scores | Share |
| --- | --- | --- | --- |
| ae187bb | (start, 12 founders) | 4,175, 4,262, 4,072 | |
| 0315948 | early growth, 16 founders | 4,926, 4,820, 4,708 | +15% |
| 60dac69 | towns can die out | 4,763, 4,759, 4,778 | about 0 |
| 4706197 | ale and tavern | 4,886, 4,847, 4,792 | +1% |
| f3218eb | settlement registry | 5,088, 5,023, 5,036 | +4% |
| d1d000f | smoke and dirt patch | 5,288, 5,033, 5,100 | about +2% |
| c821c67 | trading post, with a speed-up in the same range | 4,943, 4,604, 4,827 | -7% |
| a1607ad | tree felling | 5,005, 4,653, 4,750 | about 0 |
| 5700421 | well | 5,618, 5,128, 5,251 | +11% |
| aad103e | saves that continue exactly | 5,660, 5,249, 5,192 | about 0 |
| 1e6b3f6 | fisher and forager huts | 6,085, 5,495, 5,571 | +7% |
| 6358415 | worn earth | 5,926, 5,668, 5,725 | about +1% |
| 5658840 | council pace, with its own speed-up | 5,552, 5,495, 5,175 | -6% |

Differences under about 3% are within the noise.

## What was sped up

The per-tick code kept looking up things that had not changed: the same entity lists, the calendar date, spoilage
rates, the ground under a job. They are now looked up once per change or per minute (`src/sim/standing-query.ts`,
`src/sim/remember.ts`). A year takes about 17% less time: 6,578 ms before, 5,432-5,481 ms after, best of three.

No town changed. `tests/same-towns.test.ts` holds the complete saved state of seeds 1-10 at day 30 and at year 1,
recorded before the first speed-up, and all ten still match.

## Result

`test-perf` passed five times out of five, scoring 5,279, 5,171, 5,058, 5,080 and 5,233. That leaves at least 16%
under the limit. With 10% of the core taken away the measurement can err by 7%, so those runs still pass. The test
takes about 12 s.

The new measurement does not flatter the simulation: with the first part of the speed-up in, the old one read
4,881, 4,876 and 5,001, lower than the finished code reads now. Compare new scores with new scores only.

These runs were on this branch, on top of master 5658840, with the machine quiet.
