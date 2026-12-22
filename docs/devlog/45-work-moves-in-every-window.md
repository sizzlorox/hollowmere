# Every worker gets somewhere in a 25 s window at 3x

A watched sequence (frames t5s to t30s at 3x) covers 300 game minutes. The
question was whether a followed villager reading 'Plan: work at job' with
'Carrying: nothing' in every frame is stuck.

## Measured (seed 42, every villager, every tick, 300-tick windows)

- **Workshop, field and camp workers were fine.** On day 495 all 12 walked,
  carried a load and filled their work bar inside the window. A load takes 120
  minutes and the walk to the yard a few ticks, so six frames often miss the
  carrying: the bar over the head and the inspector's 'next load N%' show the
  rest.
- **Builders were not.** Three faults:
  1. Every 120 minutes a builder left its site with a load of the goods the
     *unbuilt* workshop would make: hides from a planned tanner, tools from a
     planned smithy.
  2. Frost stops all building (`construction.ts`), but the job market still
     posted builders. On day 300 two of them hammered at 0% all window, and
     would have all winter.
  3. A builder's bar and 'next load N%' ran the load cycle, not the site.

## Changed

- `haul.ts`: no work load leaves a site that still wants its builder.
- `jobs.ts` `assignJobs(..., frozen)`: no builder jobs while frost stops
  building, so those hands take workshop work or camp chores. When a day's
  weather turns the frost, jobs are assigned again on the next tick. A town
  loaded that morning therefore works the same jobs.
- `Settlement.workProgress`: a builder's is its site's progress
  (`Building.siteProgress`). The inspector reads
  'woodenHouse · under construction 67%'.

## Watched after

| Sequence (3x, 30 s) | Villager pixels identical (max 80%) | Distinct indicators in 6 frames | Seen |
| --- | --- | --- | --- |
| `npm run check-watch` (day 495) | 68.1% | 6 | 0 to 1 carrying per frame, yard 3730 to 4950 goods |
| day 495, follow villager 0 | 12.4% | 6 | carries 30 grain to the stockpile at t6s |
| day 120, follow villager 9 (builder) | 22.3% | 6 | house 67% at t0s, 88% at t6s, finished by t12s |
| day 300, follow villager 9 (winter) | 32.4% | 6 | works the mill; both frozen sites wait |

No sites are open on day 495 (22 of 22 buildings active), so the building
queue is judged on day 120.

`tests/sim/work-at-job.test.ts` holds all of this for days 120, 300 and 495.
