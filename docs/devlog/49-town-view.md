# The town view: who does what, and every resource over time

The brief asks for a town-hall view with each resource's count and its history,
and a list of jobs with how many people hold each. Both now open the statistics
panel (`S`).

![Town view, seed 42 day 495](49-town-view-day495.png)

## What it shows

| Part | Source |
| --- | --- |
| Town stores | every resource the town board tracks: its stock now, and a line through each monthly sample |
| Jobs | each living villager of working age (13+), counted once by workplace |
| builder | anyone on a building site or a repair, whatever is being built |
| camp chores | founders chopping and gathering for the camp, named as in the inspector |
| labourers | working age with no job |

- Jobs and labourers sum to the HUD's adult count: 20 in the frame above.
- A trade whose workplace stands empty is listed with 0.
- A resource that has run out keeps its row and reads 0.
- Each line has its own scale from 0, so 20 kg of iron is as readable as
  3000 kg of logs. Hover a line for its peak.

`tests/statistics.test.ts` ("the town view") checks the sum against the
genealogy, the holders against each villager's inspector detail, and each count
against the town board.

## Limits

- The town gives nearly everyone a job, so labourers read 0 in most frames. At
  the founding tick, before jobs are given out, all 8 settlers are labourers.
- The history starts again after loading a save, like the other charts here.
- A new kind of workplace needs a trade name in `JOB_TITLES`
  (`src/worker/town-jobs.ts`); a test fails without one.

`npm run check-layout` finds no overlap in any of its 20 states.
