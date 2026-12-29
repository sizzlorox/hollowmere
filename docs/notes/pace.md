# The 1x pace: why 4 game minutes a real second

Decided 2026-12-17, after the human watched the game in a browser and said:
"1x still goes so fast, villagers teleporting everywhere, time jumps by too fast."

## Measured before the change (seed 42, headless Chromium, `npm run check-pace`)

| date        | game min / real s | fps | largest villager jump between two frames |
|-------------|-------------------|-----|------------------------------------------|
| day 0, 08h  | 60.0              | 60  | 6.43 tiles                               |
| day 200, 10h| 60.0              | 60  | 6.30 tiles                               |

1x ran 60 ticks a second. One tick is one game minute, and an unladen adult
villager steps one tile a tick (`src/sim/movement.ts`), so at 1x a villager
crossed **60 tiles a real second** and a whole day went by in 24 s. The
renderer's glide (`src/renderer/interpolate.ts`) eased each new tile over a
fixed 300 ms, so at that rate the drawn sprite fell further behind every step
until the gap passed the 4-tile snap distance and the sprite snapped: the
"teleporting".

## What Banished does

Banished has no day/night cycle, but players time a year at 1x at about
20-60 real minutes (a month every 2-5 minutes; the official wiki says about an
hour), and its villagers visibly walk a tile or two a real second. The calm
comes from the walking: you can follow any one villager by eye.

## The choice

The sim ties walking to the clock: one tile a game minute. So walking speed,
not the calendar, sets the 1x pace. We cannot have both Banished's month
length and its walking speed without retuning every distance and duration in
the simulation, and the balance (M0-M6) is tuned at a tile a minute.

**1x = 4 ticks a real second = 4 game minutes a second.**

- Villagers walk 4 tiles a second (about 150 screen pixels a second at zoom
  1): brisk but followable. At 60 fps that is 0.07 tiles a frame.
- An hour takes 15 s, a game day 6 real minutes. "A day takes minutes."
- Slower (2 a second) makes a 12-minute day in which the town sleeps for five
  minutes; faster (6+) starts to blur villagers again.

Every other speed is an exact multiple of it (`src/worker/pacing.ts`,
`BASE_TICKS_PER_SECOND`): 3x = 12 ticks a second (a day in 2 minutes),
10x = 40, 30x = 120, 100x = 400 (a day in 3.6 s, a year in about 22 minutes).
No tick is ever skipped at any speed.

## Interpolation

The glide now takes, for each step, the time since the stream last posted a
step (capped at one 1x tick, 250 ms), so drawn villagers move at the pace
tiles arrive at any speed and never lag into a snap.

A page can still go a second or two without a frame on a busy machine
(measured 2026-12-22: 1564 ms, page idle, no long task) while the worker walks
on. The backlog then lands in one frame, often the on-time one after the late
one. At 1x and 3x villagers hurry after it, and no frame draws them more than
0.9 tiles from where the last one did. Only a tile that itself moves more than
16 tiles in one step (a load, a new world, one stall of over four seconds at
1x) snaps; lag that several short stalls add up to is walked off. From 10x up
steps arrive about as fast as frames, so there is no such cap, and a tile that
itself moves more than 4 tiles in one step (100x) is drawn where it is.

The glide tells 1x from 10x by the gaps between arrivals, and a stall can fake
10x: the unread packets (at most two, then one with the whole backlog,
`src/worker/stream-flow.ts`) are read a frame apart, and when the next tick
falls in the frame after them, three gaps in a row are a frame long. Judged on
three gaps, villagers up to 12 tiles behind snapped to their tile: the
intermittent `app-pace` failure on day 200. Walkers are now judged on the last
six gaps, which such a burst cannot fill. Measured in the browser on day 200
with eight ~2 s stalls injected to end just before a tick: 6.36 tiles before,
0.90 after. Pressing 10x or 30x at 1x takes 150 ms to show; the sprite then
hurries to its tile (3 tiles a frame at most at 60 fps; 30x used to snap 9).

## Measured after (`npm run check-pace`, in the gate step `browser-checks`)

| date         | speed | game min / real s | fps | largest jump (tiles) | tiles walked in 20 s |
|--------------|-------|-------------------|-----|----------------------|----------------------|
| day 0, 08h   | 1x    | 4.00              | 60  | 0.149                | 121                  |
| day 200, 10h | 1x    | 4.00              | 60  | 0.096                | 134                  |
| day 200, 10h | 3x    | 11.99             | 60  | 0.490                | 233 (12 s)           |
| day 200, 10h | 10x   | 40.05             | 60  | 1.863 (no snap)      | 773 (12 s)           |

The gate check (`scripts/check-pace.mjs`, verdict in `scripts/pace-check.js`)
opens the game at 1x and fails when game time runs faster than 4 game minutes
a second (5% timer slack), when a drawn villager moves more than one tile
between two consecutive frames, or when the window proves nothing (the clock
not running, under 5 fps, villagers walking under 3 tiles in all).

`npm run check-watch` (3x for 35 s) still passes (69.4% of villager pixels
identical, max 80%), but its walk and work checks only run once a window covers
a game day, and at the new pace 3x covers a third of a day in 35 s: they now
print "not enforced". So a second watch, `npm run check-watch-days` (gate step
`browser-checks`), runs the same checks at 100x for 35 s from noon. Its first
10 s cover 2.8 days (the old 3x watch covered 1.25). Frames 7 s apart
are 2800 ticks apart, a day less ~80 ticks, so all six fall between about 5h
and noon (no night frames with villagers indoors) and do not alias with the
120-tick work cycle. Measured: 67.4% of villager pixels identical (max 80%;
the old 3x watch read 66-70%); a first try at 100x/30 s from 9h, frames
2400 ticks apart, read 77.4% because half its frames fell in the evening and
at night.
