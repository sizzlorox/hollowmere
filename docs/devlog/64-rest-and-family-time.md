# 64: Rest and family time follow the daylight

[Devlog 61](61-daylight-hours.md) moved work and sleep to each day's own daylight. Two rules were left on a fixed
18:00-06:00: when rest came back, and when a family was together. At midsummer people out at work until 21:00 grew
rested from 18:00. At midwinter people in bed until 08:30 grew tired from 06:00.

## What changed

- **Rest** comes back only for a villager asleep at home at night (`Town.isAsleep`, the same rule the renderer uses to
  hide sleepers).
- **Family time** is the evening and the night of that day (`dayPart`).

Each rate had been tuned to the fixed twelve hours, so both had to change with the hours:

| `data/sim.json` needs | Before | Now | Why |
| --- | --- | --- | --- |
| `restRestorePerDay` | 0.8 | 1.6 | A midsummer night is six hours asleep, half of the old twelve. At 0.8 the settlers lost rest every day; seed 42 was empty by day 45. |
| `socialRestorePerDay` | 0.2 (the decay rate) | 0.5 | At midsummer a family has eight hours together and sixteen apart. At 0.2 a housed villager was down to 1% by Year 1 M7. |

Two rules went with them:

- **The sick sleep.** Illness outranked sleep all night, which cost nothing while everyone rested by the clock. Now it
  would wear the sick out until they died. Once rest is low (0.6), sleep counts as a need and by night outweighs
  the other needs, bar water that cannot wait. A tired villager out in a bitter cold goes to bed too, since its bed
  is by the fire it would warm at (`src/sim/systems/mind.ts`), and stays out of any bucket line. A fire still gets a
  tired sleeper up for the bucket line, but the worn out leave it for bed at night, so a fire of several days is fought
  in turns (`src/sim/systems/well.ts`).
- **Jobs assigned in the middle of an hour** (a load) look back to the hour's start to see who is lonely. Dusk and dawn
  now fall inside an hour, so that look counts the family minutes and the others apart (`src/sim/systems/jobs.ts`).
- **A villager's turn goes by its genealogy id**, not its entity id (`Town.turnOf`): the minute it thinks and the minute
  its loads of work are done. When it falls asleep now sets its rest, and a town rebuilt from `getState()` gives its
  migrants new entity ids: they went to bed at another minute than in the run they were saved from
  (`tests/sim/settlement-fuzz.test.ts`, seed 2; `tests/sim/villager-turns.test.ts`).

## The recorded towns

`tests/same-towns.test.ts` is re-recorded, because every villager's rest and company differ. Seeds 1-10 keep their
people and houses at day 30 and at year 1. Food in store is the same at day 30 and within 0.3% at year 1.

## Balance

Twelve years, [seeds 0-3](64-balance-4x12.txt), against the same seeds in [devlog 63](63-balance-10x12.txt). Every
verdict is the same: M2, M3 and M5 pass; M4 and M6 fail, since twelve years is too short to judge them.

| Seed | People after 12 years, before | Now | Died of illness, before | Now |
| --- | --- | --- | --- | --- |
| 0 | 63 | 63 | 7 | 7 |
| 1 | 57 | 57 | 7 | 7 |
| 2 | 78 | 67 | 4 | 12 |
| 3 | 66 | 66 | 6 | 6 |

Nobody died of failing health (the `health` cause, where lost sleep would show) in either run. Seed 2 took another
course, with more disease. Four seeds cannot tell whether that is chance; the M4 and M6 balance step runs more. These
runs came before turns went by genealogy id, which moves migrants and children to other minutes.

## Checks

- `tests/sim/rest-and-family-time.test.ts` follows every villager through every minute of a midsummer and a midwinter
  day, plus one who is gravely ill.
- `tests/sim/day-rhythm.test.ts` now looks at the first hour of dark, not one minute of it. In seed 42 that one minute
  finds under three quarters of the town indoors on 4 of 60 days, before this change and after: neighbours go to the
  well together. The limits are the same.
