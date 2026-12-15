# Day 1: the settlers split up to work

Seed 42, Y1 M1 day 1, watched at 1x from 05:00 (`npm run screenshot -- --day 0
--hour 5 --seed 42 --speed 1 --watch 12 --frames 6`). Frames are in
`day1-spread/`.

## Before

In `app.png` and the watched `app-t*.png` frames, all 8 settlers stood in one
clump at the tents and stockpile all day. Day 1 posts two building sites (the
first house and a hunter's lodge) with one builder each. The other six had no
job, so they took leisure by the fire. A headless probe found them at
Chebyshev distance 1 from the fire from 06:00 to 22:00.

## What changed

- **Camp chores** (`src/sim/camp.ts` `campChoreSites`, `src/sim/jobs.ts`
  `CampChores`). While the camp stands (a tent is still lived in), a settler
  with no job takes a camp chore. It chops at a treeline grove tile or
  gathers on a meadow tile. There is one site per settler, 7 to 16 tiles
  from the fire, on headings spread round the camp. Settlers choose sites
  the way they choose any job: skill against the walk from home. Sites under
  a building or on ground they cannot walk on are skipped. A chop trains
  woodcutting and a gather trains farming. The chore's workplace is the
  town stockpile, so the inspector reads `Work: camp chores`. Like any
  worker, a chore worker carries loads to the stockpile (`haul.ts` work
  loads): logs from a chop, wild food from a gather. The economy's books do
  not change: like work loads, chores are what the camp's work looks like
  on the ground.
- **Framing** (`src/renderer/town-frame.ts`). The opening view framed the
  settlers at the fire (zoom 2). It re-framed only when the town's size
  changed, so the settlers walked out of view. It now also re-frames when a
  villager leaves the framed view, until the player moves the camera. It
  does not do this for a town too big to fit even at zoom 1.

## After

| Frame | Time | What shows |
| --- | --- | --- |
| `0513-asleep.png` | 05:13 | Night: the settlers sleep in the tents. |
| `0731.png` | 07:31 | 8 at work: 4 gathering, 2 chopping, 2 building. |
| `1024.png` | 10:24 | The camp is empty. 7 settlers are at separate sites all round it. |
| `1726.png` | 17:26 | The first house stands. The settlers are still spread over their sites. |

The watch reported `8/8 villagers changed tile`.

## Tests

- `tests/sim/jobs.test.ts`, "day 1 morning". For seeds 42, 1 and 7 at 10:00
  on day 1, at least 4 of the 8 settlers are more than 6 tiles from the fire,
  on distinct tiles. The inspector names their work. This test failed before
  the change.
- `tests/sim/jobs.test.ts` covers `campChoreSites` (distinct sites, distance,
  groves, spread, water) and `assignJobs` with chores.
- `tests/renderer/town-frame.test.ts` covers re-framing on a walk-out, the
  player's camera, and towns too big to fit.
- `tests/sim/mind-goals.test.ts` used to expect seed 42's settlers to take
  leisure in their first 3 days. That leisure came from the clump, so the
  test now asserts that nobody sits at leisure while the camp has chores.
  Leisure for a villager with nothing to do is still covered by its map-less
  test.
- `tests/sim/motion-and-work.test.ts` measures a chore worker's work pose
  against its chore tile.
