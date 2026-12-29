# 82: Elected elders

The town elects three elders from its grown-ups, and the council's style is theirs. When an
elder dies the town fills that one seat as the day turns; the others sit for life. The
election is a chronicle entry with each elder's age, votes and character and the style that
follows, and its row leads to the elder.

## Traits

Every villager had the same middling traits, so an election would have changed nothing.
Settlers now get their own from the town's seed and their genealogy id, and a child takes
after both parents with a little drift. The draw uses no shared random stream, so weather,
animals and map of a seed are as they were.

## From elders to orders

The council's temper is the average of its elders:

| style | from | what it changes |
| --- | --- | --- |
| cautious or bold | frugality, bravery | how much it wants in store |
| expansionist | sociability, bravery | how full the houses are before it builds more |
| farming or hunting first | diligence, bravery | the first food building, and fields against wild food |

A middling council decides as it did before. No temper outranks a crisis or the camp's
first house, food and firewood.

## Seen in the production build

| seed | elders | style | first food building |
| --- | --- | --- | --- |
| 42 | Freya, Gareth, Elric | cautious, farming-first | field |
| 4 | Doireann, Branwen, Elric | bold, expansionist, hunting-first | hunter's lodge |

Saves carry the elders. A save from before this change loads, and its town elects a council
at the next meeting.

## Balance

`npm run balance -- --seeds 4 --years 12 --jobs 1`, against the record in 81 (full output:
[82-balance-4x12.txt](82-balance-4x12.txt)):

| | 81 | elected elders |
| --- | --- | --- |
| M2 first winter | 4 of 4 | 4 of 4 |
| M3, 40 people within 15 years | 4 of 4 | 4 of 4 |
| M4 at 12 years | 0 of 4 | 0 of 4 |
| M5 at 12 years | 3 of 4 | 3 of 4 |
| M6 collapse and recovery | none | none |
| people in year 12, seeds 0 to 3 | 61, 58, 66, 65 | 67, 58, 57, 54 |
| starved | 0 | 0 |

M4, M5 and M6 failed before this change too.

Tests: `tests/sim/council-elders.test.ts`. Towns of a given seed differ from earlier records,
so tests that relied on what one seed's villager did on one day now use another seed or day,
and the snapshots in `tests/same-towns.test.ts` were recorded again.
