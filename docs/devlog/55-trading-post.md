# 55: A trading post, and traders who walk in to barter

BRIEF "Trade": occasional traders arrive by river or road and barter at a trading post, weighted by
season and reputation. It is the only outside economy. Until now the council never ordered a post, so
no trader ever came.

## What was added

- **The council orders a trading post** once 12 people live in the town and food is not running out.
  It costs 8 of the month's 10 planning points, so homes, food and workshops usually come first.
- **A trader may set out each month** while a post stands. The chance follows the season, the town's
  reputation, and whether a river or roads lead in.
- **The trader walks in from the edge of the map**, by the quickest way over land or along the river,
  and is at the post at 09:00. The barter is at 10:00, and at 17:00 the trader walks back out.
- **Barter**: the pack holds 60 kg of seed grain, 6 tools and 4 of the animal the town has fewest of.
  The town takes what it is short of and pays with its largest surplus of equal worth, in whole units.
  It never pays with firewood, or with food unless it has 90 days of eating in hand.
- **Nothing is made or lost**: every kilogram and animal one side gives, the other receives.
- **Reputation now moves**: up 0.05 after a barter, down 0.15 after a wasted trip.
- **The chronicle has a "trade" filter.** Each entry names the trader and what both sides gave.
- **Clicking the trader opens the trading post**, whose "Doing" line says what the trader is about.

Tuning is in `data/sim.json` (`trader`). The code is `src/sim/systems/trader.ts` (the visit),
`src/sim/barter.ts` (the bargain) and `src/sim/trader-route.ts` (the way in). The trader's walk and
idle are new PixelLab art, 40 generations, logged in [art-budget.md](art-budget.md).

## A watched visit

Seed 42 in the running game. The post was ordered on day 990 and the first trader bartered on day 1119,
in year 4. These frames are the third visit, on day 1207:

| Time | Trader | Post's "Doing" line |
| --- | --- | --- |
| 08:42 | walking in, bottom left | |
| 09:22 | at the post | "Trader Warin of Ashford is laying out wares" |
| 10:07 | at the post, barter done | "Trader Warin of Ashford is packing up" |
| 17:05 | walking away | |
| 22:21 | gone | |

![Walking in](55-trader-coming-0842.png)
![At the trading post, with the chronicle's trade entries](55-trader-at-post-1007.png)
![Leaving](55-trader-leaving.png)

A game saved at 10:07 and loaded again later has the trader back at the post.

## Balance

4 seeds x 12 years: seeds 42, 3, 5 and 45. The "before" run is the code this step started from, and its
figures equal [53-balance-4x12.txt](53-balance-4x12.txt). Full output after:
[55-balance-4x12.txt](55-balance-4x12.txt).

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 4 of 4 | 4 of 4 |
| M3: 40+ people within 15 years | 3 of 4 | 4 of 4 |
| M5: chains exercised, nothing stuck or unbounded | 3 of 4 (seed 45's leather) | 4 of 4 |
| People at the end, seeds 42 / 3 / 5 / 45 | 38 / 57 / 60 / 23 | 64 / 60 / 62 / 22 |
| Deaths by starvation | 38 | 36 |

M4 and the collapse half of M6 fail in both runs; 12 years is too short to judge them. Four seeds are
too few to say that trade makes towns grow: any change to what the council orders shifts the whole run.
Seed 45 still starves back to 22 people.

The balance run plays the town without the game's live climate and ecology, so its seed 42 is not the
town above: there the post is ordered on day 600.

## Known limits

- The town nearly always pays in logs, because the log store is always full.
- "Down the road" means over land. No road is laid to the edge of the map.

## Checks

- `tests/sim/trader.test.ts`: the order, the way in, the visit, the exchange with all stocks counted on
  both sides, and saves
- `tests/sim/trader-seed42.test.ts`: seed 42 as played has a barter within 12 years
- `tests/worker/render-trader.test.ts`: the trader's art, movement, click and chronicle entries
