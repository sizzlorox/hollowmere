# 75: Towns can die again, and the balance run plays the game's own towns

Follows [53-balance-8x40.txt](53-balance-8x40.txt), where M4 passed in only 5 of 8 seeds and no town
collapsed (M6).

**The 50 seeds x 50 years acceptance run on this tuning is not finished, so M4 and M6 have no
verdict yet.** What follows is what changed and what is measured so far.

## What was wrong

| Cause | Change |
| --- | --- |
| Everyone past childhood lived to exactly 80 | From 60, a rising share of the old die each year (`lifecycle.oldAgeDeathByAge`) |
| A failed harvest spared the grain fields and the meadows | Both bear the share the weather left |
| The last few people lived for years on the milk of a herd kept for a hundred | Milk feeds by its calories (`settlement.mealCaloriesPerKg`), and a starving town eats its herd, the milk cows last |
| Grain came in with nobody to cut it | Only as many fields are cut as there are hands (`TownTable.fieldsCut`) |
| Failed harvests rarely came in a row | `failedHarvestSpellChance` 0.4 to 0.5; `harvestLabour` asks 3 workers per field |
| The balance run was not playing the game's towns | See below |

## The balance run and the game played different towns

As a day turns, the game holds the council and then fells the trees on the ground the town has taken,
and it does so at founding too. The balance run felled first, and not at founding. Seed 5 left the
game's town on day 96. By Y25 M4 it had 17 people where the game had 102.

Both now found their town and turn its day through one module, `src/sim/town-day.ts` (`foundTown`,
`turnDay`), so there is no second copy of the order. With the order corrected, seed 5 was identical
for 720 days, and `tests/sim/balance-plays-the-game.test.ts` keeps it so for the first 110.
Balance results from before this commit are for towns the game never plays.

## Measured before that fix

14 seeds x 50 years at bce688c, same tuning, stopped when the difference was found. A guide only:

- Collapsed: seeds 5 and 49. Crashed and regrew: seeds 3, 15, 34, 37 and 45.
- M5 passed in all 14.
- M4 failed in one, seed 34: life expectancy 12.9 years, and the floor is 15.

## To finish

Run it on a remote or cloud machine, not on the owner's PC: it fills every core it is given for
hours (about 8 hours on 4 cores here). On a checkout of this branch there, after `npm ci`:

```
npm run balance -- --seeds 50 --years 50 --jobs <cores> --checkpoint out/159-50x50.jsonl
```

It resumes from the finished seeds. No seed has finished on the corrected tool yet, so the run starts
from nothing. Copy its report to `docs/devlog/` and record the M2-M6 verdicts here.
