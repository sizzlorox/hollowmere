---
name: verify-app
description: Use when you must see, run or drive Hollowmere in a browser to prove a change works, locally or on the deployed Pages game. Keep it current.
---

# verify-app

When a step here is wrong or missing, fix this file in the same change.

## Play the game to a date

`npm run -s live-play -- --until "<game date>"` opens the deployed game (https://sizzlorox.github.io/hollowmere/) as a player gets it and plays it to that date. It prints one JSON report: page errors, buildings per game day, the Chronicle's council entries and the screenshot paths. It exits 1 on any page error, or when the date is not reached within `--max-minutes`. All flags are described at the top of `scripts/live-play.mjs`.

- The council's first weeks, building by building:
  `npm run -s live-play -- --seed 42 --until "Y1 M2 D6"`
- The first day at 10x, with the late afternoon and dusk:
  `npm run -s live-play -- --seed 42 --speed 10 --until "Y1 M1 D2" --shots "D1 16:30,D1 19:30"`
- Half a year at 100x:
  `npm run -s live-play -- --seed 42 --speed 100 --until "Y1 M6 D1" --max-minutes 30`

Check a change before it is deployed on a production build of it: `npm run build`, then `npx vite preview --port 4173 --strictPort` in the background, and add `--url http://localhost:4173/`.

## Look at one moment

`npm run screenshot -- --day 200 --hour 12 --out out/x.png` fast-forwards the dev build to a date without playing it. `npm run check-*` are the checks of one behaviour each; the header of each script in `scripts/` says what it proves.

## Done when

You read the report and looked at the screenshots, not only the exit code, and `wololo verify` is green.
