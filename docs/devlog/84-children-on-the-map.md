# 84: Children on the map

The HUD counted children nobody could find. Anyone born in the town had no place on the map, not
even once grown, so nothing was drawn and a birth in the chronicle led nowhere. Now a child is at
its home from birth, walks about by day and goes in at night.

![Seed 42, day 495, 13:45: a child followed, and others among the houses](84-children-on-the-map/followed.png)

The opening view at noon and the same view an hour later:
[noon](84-children-on-the-map/noon.png), [later](84-children-on-the-map/later.png).

## A child's day

| who | by day | evening and night |
| --- | --- | --- |
| under 6 | plays near home, keeps a parent company | at home |
| 6 to 12 | school from 9 to 12 where one stands, then light chores, play, a parent | at home |
| grown | walks to its job, or rests at home | at home |

Light chores are helping in a field that has work, fetching water and feeding the animals. A turn
lasts 30 minutes. The numbers are in `childhood` in `data/sim.json`.

Children can be clicked and followed, and the inspector says what one is about. They take no adult
job and are sent on no errand. Saves carry their rounds, and a save from before this change puts
them at home.

## What it does not do

- Chores and lessons are walked to and shown, but bring in nothing new. Children's hands at the
  harvest and the school's teaching were already reckoned elsewhere, and still are.
- The town-born still have no needs or mind once grown. They are counted in workshops and fields,
  but one given a builder's job stands on the site and builds nothing. That was so before, unseen.
  It is in the queue, because mending it changes the balance after about year 13.

## The towns are the same

A round follows the clock and draws no random numbers, so the town lives as it did. The state of
seed 42 over 18 years and seed 3 over 16, compared every quarter year with the code before this
change, is identical apart from the new places. In `tests/same-towns.test.ts` seven year-1 state
hashes were recorded again, since saves now hold those places; people, houses and food there are
unchanged.

## Balance

`npm run balance -- --seeds 4 --years 12 --jobs 1` prints the same with and without this change,
line for line but for the seconds it took (full output: [84-balance-4x12.txt](84-balance-4x12.txt)):

| | both |
| --- | --- |
| M2 first winter | 4 of 4 |
| M3, 40 people within 15 years | 4 of 4 |
| M4 at 12 years | **FAIL**, 0 of 4 |
| M5 at 12 years | 4 of 4 |
| M6 disaster types | **FAIL**, 9 of 10: no famine |
| M6 collapse and recovery | **FAIL**, none |
| people in year 12, seeds 0 to 3 | 60, 60, 64, 56 |
| starved | 0 |

M4 and M6 fail without this change too. They passed in the last run of 50 seeds and 50 years
([83](83-balance-after-vegetables.md)), which was not repeated here.

Tests: `tests/worker/town-frame.test.ts`. In the running app: `npm run -s check -- children`.
