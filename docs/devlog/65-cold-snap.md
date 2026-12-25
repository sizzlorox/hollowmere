# 65: A cold snap costs warmth, not sleep or the town

Seed 42, day 90, the debug menu's cold snap (-20 °C for 3 days), then 6 days:

| | Before | Now |
| --- | --- | --- |
| Lowest rest of anyone living | 0.162 (harm starts at 0.15) | 0.725 |
| Lowest health | 0.645 | 1.0 |
| Alive afterwards, of 12 | 1 | 12 |

## Why they were tired

They sat up all night. At night only a villager already short of rest (0.6 or less) slept in the cold. One who was
chilled but still rested wanted "warmth", which outranked sleep. In a snap the fire never warmed it enough to be
satisfied, so it sat awake beside its own bed until dawn. The first full night of the snap was lost that way. No
bucket line was involved: nothing burned.

At night the cold now sends a villager to sleep by its fire, tired or not (`src/sim/systems/mind.ts`). A chilled one
stays out of the bucket line too (`src/sim/systems/well.ts`). This alone lifts the lowest rest to 0.570, with the same
11 deaths.

## Why 11 of 12 died

This was not intended. The hearth adds a fixed warmth to a home. Devlog 48 set it to 14 °C to keep a lit home
comfortable at -10 °C, the coldest a winter day gets. The snap came later (devlog 51) at -20 °C. There a home with a
lit fire felt like 0 °C, so people froze in three days with wood in the house and a coat on.

`needs.warmth.firewoodBonusTemperature` is now 22. At -20 °C a lit home stays 2 °C short of comfortable: people cool
slowly, stay in once they are chilled, and warm up when the snap ends. A home without a fire still freezes.

Six other snaps (seeds 1, 3, 7 and 42, in spring, summer, autumn and winter) kept rest at 0.728 or more and health at
1.0. One of them, seed 3 on day 90, lost one of its 12 people. Every snap has a small chance of killing one villager
outright, and that is unchanged.

## Ordinary years

A lit home was already comfortable on every natural winter day, so nothing else moves. `tests/same-towns.test.ts`
(seeds 1-10, day 30 and year 1) passes without being re-recorded.

## Checks

- `tests/sim/rest-and-family-time.test.ts`: the seed 42 snap keeps rest at 0.5 or more, everyone sleeps through its
  nights, and nobody dies. All three failed before.
- `tests/disaster.test.ts`: a lit hearth carries a villager in a half-worn coat through a snap; no hearth does not.
- `tests/sim/well.test.ts`: chilled villagers sleep instead of joining the line, rested or tired.
