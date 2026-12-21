# Y2 M5: the dairy workers' work cycle, on screen

Seed 42, day 495 (Y2 M5), Alden (`select=villager:0`, `Work: dairy`) watched
at 1x from 10:00. Frames are in `dairy-work-cycle/`.

## The report

In `app-day495-work-t5s.png` and `-t30s.png`, Alden stood on the same tile by
the dairy with `Carrying: —`. Two other workers held their tools in the same
poses 25 s apart. This read as idling at the door.

## What the frames were showing

- **`app-day495-work` is paused.** Its URL has no `speed=`, so every frame
  is the same tick.
- **Watched frames alias with the work cycle.** A worker loads every 120
  ticks (`data/sim.json` `workLoads.ticksPerLoad`): about 80 ticks working
  at its tile, then about 20 ticks carrying its product to the yard and
  about 20 walking back. `npm run screenshot -- --watch` frames come out at
  a 1 s cadence, which is 60 ticks at 1x, even when the requested spacing
  is 1.25 s or 1.5 s. So every frame lands at the same one or two points of
  the cycle. In an 11-frame 1x watch from 11:00, the 9 frames from 13:11
  to 21:12 all caught Alden working at his tile. At 3x the cadence is 3 game hours, so the frames
  also cross into the night.
- **Watched poses alias with the animation.** The work and carry loops last
  exactly 1 s (farm 8 frames at 8 fps, carry 6 at 6, chop 8 at 8). They run
  on wall-clock time, so frames a whole number of seconds apart show the
  same pose.
- **The inspector refreshes every 500 ms.** That is longer than a carry
  takes at 1x (20 ticks, 0.33 s), so `Carrying:` seldom shows the load. The
  sprite does.

The defect that was real was where workers stood. The first worker of every
workshop stood off its corner, which reads as beside it on the road.
`assignJobs` now takes the ring's side tiles first (`sidesFirst` in
`src/sim/jobs.ts`).

## After

These frames were taken at chosen ticks of Alden's cycle (polling
`window.Hollowmere.status().tickCount` and screenshotting at that cycle
phase), not at a fixed wall-clock cadence. Positions come from
`window.Hollowmere.villagers()`.

| Frame | Time | Alden |
| --- | --- | --- |
| `1234-work.png` | 12:34 | At the dairy's side tile (121,136), `work at job`, tool down. |
| `1249-work.png` | 12:49 | Same tile, a different pose: the work animation is running. |
| `1320-carry.png` | 13:20 | At the town yard in the carry pose, with cheese (`carry=cheese` in the feed). |
| `1352-back.png` | 13:52 | On the road back to the dairy (121,133), hands empty. |
| `1437-work.png` | 14:37 | Back at the dairy's side tile, working: the next cycle. |

The other dairy worker and the workers nearby are in different places and
poses from frame to frame too.

## Work progress on screen

Tick-locked frames prove the cycle. The watched sequence (`app-day495-work-running`,
t5s to t30s at 3x) still caught a worker at its tile looking the same. So
the work itself now shows. The feed carries `workProgress` (0..1, toward
the next load, `haul.ts loadProgress`) while a villager is at work. The renderer
draws it as a bar over the worker's head (`workBars` in
`src/renderer/systems/effects.ts`), and the inspector's Work row reads
`dairy · next load N%`. The bar is redrawn each frame from the feed. The
inspector re-renders only once a second (180 ticks at 3x, more than a whole
load), so its N% is a sample, not a readout to judge progress by.

In the gate's watched sequence after this change, Alden walks (t10s), works
under a part-filled bar (t15s), and stands elsewhere at t30s. The other
dairy workers show bars at t25s. Close-ups 0.7 s apart at 1x show his bar going
from about 45% to 80%.

## Tests

`tests/sim/jobs.test.ts`, seed 42 from day 495 10:00, 5400 ticks (30 s at
3x), every tick on the render feed. Every workshop worker, the dairy's
included:

- is drawn `work at job` only on a tile that shares a side with its
  workshop;
- carries its workshop's product out at least twice;
- has `workProgress` on the feed exactly while drawn working, rising every
  tick there, and leaves with a load only once it has reached its last step;
- never stands still, empty-handed and not working, for more than 10 ticks;
- visits 3 or more tiles.
