# 53: Grain, malt, ale and an evening at the tavern

BRIEF "Depth reference": longer production chains, and comforts that lift mood and pull people across
town at set times. This is the first of each.

## What was added

- **Malthouse**: 2 grain make 1 malt. It leaves 6 grain per villager in the store, for bread.
- **Brewhouse**: 1 malt makes 4 ale.
- **Each has its own worker** (maltster, brewer), its own stock and its own line in the inspector.
- **Tavern**: the council orders one once 18 people live in the town and nobody is going hungry. The
  tavern makes the town want ale, so the council then orders the malthouse, the brewhouse and, when
  the store has no grain, a sowing.
- **Evenings, 19:00 to 21:00**: while there is ale, half the adults (each comes every other day) leave
  work or home and walk to the tavern. Each drinks one measure from the store, and halfway through
  the evening neighbours talk. Hunger, cold and illness come first.

Tuning is in `data/sim.json` (`tavern` and the two recipes). The code is `src/sim/tavern.ts`.
The art is 15 new PixelLab sprites, 136 generations in four batches, logged in
[art-budget.md](art-budget.md).

## A watched evening

Seed 3, day 914, 24 people, taken from the running game:

| Time | Inspector | Villagers at the tavern |
| --- | --- | --- |
| 18:45 | "opens at 19:00" | 0 |
| 20:05 | "pouring ale for 8 guests" | 8, each on a tile of their own |
| 22:05 | "opens at 19:00" | 0 |

![Before opening](53-tavern-before-opening-1845.png)
![In the evening](53-tavern-evening-2005.png)
![After closing](53-tavern-after-closing-2205.png)

The tavern's windows glow after dark while it has guests. That was added after the frames above; the
same evening at 20:00 with it:

![Windows lit](53-tavern-lit-2000.png)

`tests/sim/tavern.test.ts` covers the walk there and home, the drink and the mood: the same villagers
in the same town are happier by at least 0.05 when there is ale. `tests/ale-chain.test.ts` covers the
chain and the council's orders.

## Balance

### 4 seeds x 12 years, with and without the chain

Seeds 42, 3, 5 and 45. Full output: [before](53-balance-4x12-before.txt), [after](53-balance-4x12.txt).

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 4 of 4 | 4 of 4 |
| M3: 40+ people within 15 years | 4 of 4 | 3 of 4 (seed 42 peaked at 38 in year 12) |
| M5: chains exercised, nothing stuck or unbounded | 4 of 4 | **3 of 4: seed 45 fails, leather "unbounded"** |
| People at the end, seeds 42 / 3 / 5 / 45 | 42 / 65 / 58 / 13 | 38 / 57 / 60 / 23 |
| Deaths by starvation | 49 | 38 |

Malt and ale were made in all four towns and were never stuck at zero or unbounded. M4 and M6 cannot
be judged at 12 years: both runs fail them. Four seeds are too few to say whether the chain changes
growth. A second run after the seating cache was added gave the same verdicts, per-seed lines and
malt, ale and leather figures.

Seed 45's leather is not piling up. It arrives once a year at the autumn cull and is nearly gone
within the year. The last three culls left 6, 15 and 51 kg, and at 12 years the check compares single
years, so it read three rising culls as runaway growth. In the 40-year run below, seed 45 passes.

### 8 seeds x 40 years

Seeds 5, 34, 45, 15, 37, 1, 4 and 42. Full output: [53-balance-8x40.txt](53-balance-8x40.txt).

| Criterion | Verdict |
| --- | --- |
| M2: first winter survived | PASS, 8 of 8 |
| M3: 40+ people within 15 years | PASS, 8 of 8 |
| M4: plausible ages at year 40 | **FAIL, 5 of 8** (needs 90%): seeds 5, 34 and 1 |
| M5: chains exercised, nothing stuck or unbounded | PASS, 8 of 8; first ale in year 3 or 4 |
| M6: every disaster type occurs | PASS, 10 of 10 |
| M6: towns collapse and some recover | **FAIL: 0 collapsed**, 3 recovered (45, 15, 37) |

[52-town-collapse.md](52-town-collapse.md) passed both M4 and M6 before this change, on 13 seeds that
include seven of these. The two failures are linked. In doc 52, seeds 5 and 34 died out, which counts
for M6 and leaves them out of M4. Here they crash too, but one to three people hang on (seed 5 ends
as one child of 3), so nothing counts as a collapse and M4 judges them. Seed 1 misses narrowly: 24
people under 15 against 25 over 60.

**It is not known whether ale causes this.** There is no 40-year run without ale on the same commit,
and doc 52 already found that small changes decide which towns die. The follow-up is queued.

## Known limits

- **The first ale can take a long time.** In seed 3 the malthouse and brewhouse stood from about day
  720, but there was no grain to spare until the harvest near day 910. Until then the inspector says
  "out of ale".
- **M4 and M6 fail at 40 years**, as described above.
