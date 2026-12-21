# All 8 settlers in the opening frame

An older `app-t30s.png` (Y1 M1 day 2, 8 people) showed about 6 villagers, with
the camp in the middle of the screen and settlers far out at the edges. On the
HEAD this step started from, the 1280x800 page already showed all 8. But two
things were missing: a live check that the frame shows one villager per person
the HUD counts, and an honest fit test. The fit test padded every villager as
if it were a house roof.

## Change

- `src/renderer/camera.ts`: `fitTo` takes an optional `pad` on each point.
  Each point is padded by its own sprite, not by one shared pad.
- `src/renderer/town-frame.ts`: villagers are padded by `VILLAGER_PAD`
  (40 px each side, 64 px above, 20 px below). That covers the largest villager
  frame (68x68 work sprites, foot at 34,53) plus the work bar. Before, a
  villager got the building pad `TOWN_PAD` (104 px above). With that pad, the
  settlers spread round the camp on day 2 could fail to fit at zoom 1. When the
  town does not fit, the framing stops following it, so settlers who walked
  off stayed out of view. The same pad decides when a settler has walked out
  of view.
- `scripts/check-framing.mjs` (`npm run check-framing`): live sessions
  (`LIVE_STATES`). The bare URL is judged on its first ready frame, and seed 42
  day 2 from 07:00 at 3x is sampled every 2 s for 10 frames. In each frame the
  number of villager sprites must equal the HUD's "N people", and every
  villager and building must be on the canvas and under no panel.

## Evidence

`npm run check-framing` on this branch:

```
check-framing: ok   opening tick 0: 8 villager sprites for 8 people, all in the clear map
check-framing: ok   day2-morning tick 1862: 8 villager sprites for 8 people, all in the clear map
...
check-framing: ok   day2-morning tick 2081: 8 villager sprites for 8 people, all in the clear map
```

- Opening frame, Y1 M1 day 1 00:00, zoom 2: all 8 settlers at the fire, clear
  of the HUD and panels.
  ![opening](y1m1-opening-8-settlers.png)
- Day 2 07:02 at 3x, zoom 1: the settlers have walked out to chop and gather,
  and all 8 are still in view.
  ![day 2 morning](y1m1-day2-morning-8-settlers.png)

Day 2 at 10:00 was probed on seeds 1, 3, 7 and 11 at 1280x800: 8 of 8 drawn,
none under a panel.

## Limits

- Zoom stays an integer (crisp pixels), so it never goes below 1. In a
  1024x640 window on day 2, the settlers' sprites span 484 px against a
  470 px clear map, and one or two sit at the edge. No integer zoom can fit
  them there. The 1280x800 page used by the checks fits.
- At the default 1x pace (a day in 360 s), the game opened at 00:00 and the
  settlers went to bed indoors within about 12 s. So the app check's frames
  (app-b1: 02:13 in the rain) drew 0 villager sprites for 8 people. Fixed
  below: the game now opens at 07:00.

## Opening at 07:00 (dawn start)

The sim still starts at tick 0, midnight of day 1. The live game no longer
shows that night: a new world (the bare URL, and the World ▸ new-world
button) is fast-forwarded headlessly to `openingTick()` = 07:00 on day 1
(`src/sim/clock.ts` `OPENING_HOUR`, used by `src/renderer/sim-client.ts`).
Every tick of the night is simulated, none skipped. A URL date (`?day=`,
`?hour=`) still wins, so `?day=0&hour=0` shows midnight.

Why 07:00: on day 1 the climate gives sunrise at 05:57 (minute 357). With
the renderer's 60-minute twilight, full light starts at 06:57. Probed on
seeds 1, 3, 7 and 42: at 06:00 all 8 settlers are up but idle; at 07:00 all
8 are up and 7 of 8 are at their jobs.

Checks:

- `tests/sim/clock.test.ts`: on seeds 42, 1 and 7, tick 0 has daylight 0.
  At `openingTick()` it is day 1 with daylight 1, 8 people, 8 villagers,
  none asleep, and at least 6 at work.
- `npm run check-framing`: the `opening` live state now also fails when
  the HUD time is outside 07:00-18:00 (`daylightProblems`, tested in
  `tests/check-framing.test.ts`). On this branch:

```
check-framing: ok   opening tick 424: 8 villager sprites for 8 people, all in the clear map
```

![opening at 07:03](y1m1-opening-0700-8-settlers.png)

Seed 42 bare URL, 1280x800: Y1 M1 day 1 at 07:03, in spring rain. The
settlers are out at the woodpile, the field and the treeline around the
tents.
