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
growth. The "after" run predates a later change to `src/sim/tavern.ts` that caches the seating and
adds the inspector line.

## Known limits

- **The first ale can take a long time.** In seed 3 the malthouse and brewhouse stood from about day
  720, but there was no grain to spare until the harvest near day 910. Until then the inspector says
  "out of ale".
- **The tavern's windows stay dark in the evening.** Only houses light up at night.
