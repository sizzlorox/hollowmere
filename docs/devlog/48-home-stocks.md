# 48: Every home has its own food and firewood, and someone carries it there

Follows [46-early-growth.md](46-early-growth.md) and
[43-acceptance-head.md](43-acceptance-head.md). The BRIEF's genre reference says villagers carry
food and firewood from storage into their own home's stock, and fetch more when it runs low.
Until now every meal and every hearth drew on the town store directly.

**In short:** each home keeps its own stock. It is filled only by a person walking to storage and
back. A home without wood is cold, however full the store is. The balance is close to what it was,
after one tuning change to how warm a lit hearth is.

## What changed

- **Stock.** `src/sim/home-stock.ts` holds food and firewood per home. Both are saved and hashed.
- **Fetching.** Below 3 days of either good, someone goes to the nearest storage and brings the
  home back up towards 10 days (`homeStock` in `data/sim.json`). People without a job go first,
  builders on a site last. The trip is an ordinary haul: one tile a tick, with the load in hand.
- **Use.** Meals come out of the home's food each day. In winter its hearth burns the home's
  firewood, and the hearth on screen goes dark when that wood is gone.
- **Inspector.** Houses and villagers have an "At home" row with kg and days left.

## Results

Balance numbers are from [48-home-stocks-balance.txt](48-home-stocks-balance.txt): sim commit
af6cb35, 8 seeds x 15 years, 1451 s. That size covers M2 and M3 to their full 15 years and keeps
the run under half an hour. It is not the brief's 50 seeds.

| Criterion | Verdict | Evidence |
| --- | --- | --- |
| A home running low makes a resident walk to storage and carry goods back | **PASS** | `tests/home-stock.test.ts` |
| A house with no firewood is cold while the store is full, until someone fetches it | **PASS** | `tests/home-stock.test.ts` |
| A watched day shows the carry | **PASS** | Seed 42, day 300, 06:05 to 06:37 at 1x: Doireann walks to the stockpile, takes 3 kg of firewood and carries it home, and "At home" goes from 0.7 to 3.7 kg. Three people fetch that morning, and the HUD's town firewood falls from 274 to 265 kg. Mid-trip at 06:18: [48-carry-firewood-home.png](48-carry-firewood-home.png). A house: [48-house-stock-inspector.png](48-house-stock-inspector.png) |
| M2: 8 settlers survive the first winter in >= 70% of seeds | **PASS: 8 of 8 seeds** | "M2 first winter: PASS 100.0% of 8 seeds survived (need >= 70.0%)". "M2 strict: 6/8 seeds lost nobody in year one" |
| M3: >= 60% of seeds reach 40+ people within 15 years | **PASS: 8 of 8 seeds** | "M3 growth: PASS 100.0% of 8 seeds reached 40+ within 15 years (need >= 60.0%)". Reached in year 5 (5 seeds) or 7 (3 seeds) |
| M3: every council decision has a logged reason | **PASS** (3033 of 3033) | "M3 reasons: PASS 3033/3033 decisions logged with a reason (3033 chronicle entries)" |
| M5: every chain exercised, nothing stuck at zero | **PASS over 15 years**, not the brief's 30 | "M5 economy: PASS 8/8 surviving seeds exercised every chain within 15 years". Firewood in the store: "min 52 max 1543" |
| M4 and M6 | **Not judged** | Both lines print FAIL. M4 is judged at year 40, and M6 over 50 seeds x 50 years; this run has neither |

Nobody died of cold or starvation in the 8 seeds: "starvation=0, cold=0". Final populations are
70 to 81.

## Compared with before

Seeds 0 to 7 reach 40 people in the same years as in
[46-early-growth.txt](46-early-growth.txt) (sim commit aebf96a). That is not a clean
comparison, because other sim changes landed in between. The clean one is a yearly probe of the
commit just before this change, on two seeds that meet a famine
([48-home-stocks-probe.txt](48-home-stocks-probe.txt)):

| Seed | People at year 8, before | After | Starved by year 8, before | After |
| --- | --- | --- | --- | --- |
| 42 | 46 | 47 | 8 | 6 |
| 31 | 26 | 26 | 29 | 29 |

No villager-day was cold in either run after the change, and no home was found bare.
Two seeds are too few to call the small difference in seed 42 an improvement.

## The hearth is warmer, on purpose

The needs system used to be told it was 6 °C outside all year, so cold never mattered. It now gets
the day's real winter temperature. With the old hearth bonus of 8 °C, most of the villagers with a
body died of "health" within an 8-year probe, even in heated homes. The bonus
(`needs.warmth.firewoodBonusTemperature`) is now 14, which keeps a lit home comfortable at -10 °C.
An unlit home still gets cold.

## Limits

- **People born in town never walk.** They have no body in the sim, so a home where only they live
  has its goods fetched by a neighbour. Such a home uses the town store for any shortfall. Queued
  as a finding.
- **Campers use the store.** People with no home, or an unfinished one, eat and warm themselves
  from it directly.
- **A town with no council freezes.** Nobody makes firewood without one, so the founders' 50 kg runs
  out. In the seed 5 town of `tests/sim/home-balance.test.ts`, that is around day 318 of year one,
  and 11 of its 12 people die of cold. The game always has a council. Those deaths showed that the
  founders' tents did not even out after a loss; `spreadHomes` now does that until a house stands.
- **Hearths burn in winter only**, as before.
- **The house inspector also shows "Stock: 0.0 log, 0.0 plank"**, an older row that says nothing
  useful for a home. Queued as a finding.
