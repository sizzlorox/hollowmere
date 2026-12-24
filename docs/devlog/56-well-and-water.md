# 56: A well, drinking at the water, and bucket lines

BRIEF: thirst is met at a well or river, and villagers form bucket lines from wells. Until now no well
was ever built, thirst was met wherever a villager happened to stand, and an invisible well at the camp
centre helped put out fires.

## What was added

- **The council orders a well in the second month**, right after the woodcutter and before any craft.
  It goes on the nearest ground to the homes with room to stand all round it. In seeds 42, 3, 15, 1, 5
  and 45 it was ordered on day 30 and stood on day 31.
- **A thirsty villager walks to the nearest water**, a well or a river or lake shore, drinks for a few
  minutes and goes back to what they were doing. By day they go when a little thirsty, and wait longer
  when the water is far. A parched villager goes at any hour, before anything else.
- **A fire within 6 tiles of a well calls a bucket line**: up to 6 people, each on their own tile
  between the well and the fire. Someone starving or parched sees to that first. They go back to their
  day when the fire is out.
- **The people put the fire out, not the well.** Each midnight every burning tile in reach of the line's
  well may go out: a 50% chance for a full line of 6, less for a shorter one, none with nobody there. In
  seeds 42, 3, 15 and 7 the line held 5 or 6 people day and night.
- **The invisible well is gone.** Only a finished well helps against fire.
- **The chronicle says how a fire ended**: "fire put out by a bucket line" or "fire burnt out".
- **Clicking the well** shows who it serves: "giving water to 2 villagers", or "bucket line to the fire:
  5 people".

Tuning is in `data/sim.json` (`water`, and `bucketRangeTiles`, raised from 3 to 6). The code is
`src/sim/systems/well.ts` (who goes and when), `src/sim/water.ts` (the nearest water to every tile),
`src/sim/bucket-line.ts` (the line) and `src/sim/council-well.ts` (the order).

## Watched

Seed 42 in the running game, day 41, by `npm run check-well`. At 06:04 two villagers stand at the well.
The fire is then started from the debug menu, and at 06:19 the line has formed.

![Two villagers drinking at the well](56-well-drinking.png)
![The bucket line between the well and the burning house](56-well-bucket-line.png)

## Balance

8 seeds x 12 years, run as two sets of four. "Before" is the code this step started from. Full output
after: [56-balance-8x12.txt](56-balance-8x12.txt).

| | Before | After |
| --- | --- | --- |
| M2: first winter survived | 8 of 8 | 8 of 8 |
| M3: 40+ people within 15 years | 8 of 8 | 8 of 8 |
| M5: chains exercised, nothing stuck or unbounded | 7 of 8 | 8 of 8 |
| People at the end, seeds 42 / 3 / 5 / 45 | 64 / 60 / 62 / 22 | 64 / 65 / 50 / 23 |
| People at the end, seeds 7 / 11 / 15 / 21 | 64 / 62 / 63 / 29 | 60 / 62 / 70 / 55 |
| Deaths by thirst | 0 | 0 |
| Deaths by starvation | 58 | 54 |
| Deaths by fire | 9 | 8 |

M4 and the collapse half of M6 fail in both runs; 12 years is too short to judge them.

Starvation moves between seeds more than it changes in total: seed 5 now loses 18 people it did not lose
before, and seed 21 no longer loses 22. Seed 45 loses 36 in both. Eight seeds are too few to credit the
well with the difference in either starvation or fire deaths.

## Known limits

- The council digs one well per town, and another only when that one is lost. Homes more than 6 tiles
  from it get no bucket line.
- Only whoever is in the line at midnight counts, however long they have been there.
- One line forms at a time, for the fire nearest a well.
- Children under 2, and anyone with no water they can walk to, still drink where they are.

## Checks

- `tests/sim/well.test.ts`: every drink is at a water source, the well stands early, the bucket line, and
  a fire near a well is out after a day more often than one without, but not when nobody comes
- `tests/sim/council-well.test.ts`: when the well is ordered, why, and where
- `tests/sim/fire-map.test.ts`: no bucket help until a well is finished and manned, and more from a fuller line
- `npm run check-well`: the two views above, in a real browser; now a gate step
