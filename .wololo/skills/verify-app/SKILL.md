---
name: verify-app
description: Use when you must see, run or drive Hollowmere in a browser to prove a change works, locally or on the deployed Pages game. Keep it current.
---

# verify-app

When a step here is wrong or missing, fix this file in the same change.

## Play the game to a date

`npm run -s live-play -- --until "<game date>"` opens the deployed game (https://sizzlorox.github.io/hollowmere/) as a player gets it and plays it to that date. It prints one JSON report: page errors, buildings and the HUD's other totals (people, food, firewood, wild animals, herd) per game day, the Chronicle's council entries and the screenshot paths. It exits 1 on any page error, or when the date is not reached within `--max-minutes`. Each shot is taken on the very minute asked for. All flags are described at the top of `scripts/live-play.mts`.

- The council's first weeks, building by building:
  `npm run -s live-play -- --seed 42 --until "Y1 M2 D6"`
- The first day at 10x, with the late afternoon and dusk:
  `npm run -s live-play -- --seed 42 --speed 10 --until "Y1 M1 D2" --shots "D1 16:30,D1 19:30"`
- Half a year at 100x:
  `npm run -s live-play -- --seed 42 --speed 100 --until "Y1 M6 D1" --max-minutes 30`

Check a change before it is deployed on a production build of it: `npm run build`, then `npx vite preview --port 4173 --strictPort` in the background, and add `--url http://localhost:4173/`.

## Compare two runs

Save each report (`npm run -s live-play -- --seed 42 --until "Y1 M2 D6" --report out/before.json`), then `npm run -s live-play-compare -- out/before.json out/after.json`. It prints the page errors, the days on which buildings or HUD totals differ (`before -> after`) and the council orders made in one run only (date and project, newest first). It exits 1 on a new page error, on a later run that did not reach its date and on two different seeds; a changed total or order alone exits 0, so read them. Give both runs the same `--seed` and `--until`.

## Look at one moment

`npm run screenshot -- --day 200 --hour 12 --out out/x.png` fast-forwards the dev build to a date without playing it. `npm run check-*` and `npm run -s check -- <name>` are the checks of one behaviour each; the header of each script in `scripts/` says what it proves. `npm run -s check` lists the names; a new check is a file in `scripts/checks.d/` (see the README there), not a script in `package.json`. `npx tsx scripts/browser-checks.mjs <name> <name>` runs several in one server and one browser and ends with the seconds each took and why the failed ones failed.

- Fire anywhere in the town: `npm run -s check -- fire` presses Fire in the debug menu until a building 30 or more tiles from the camp burns, and proves that its chronicle row is the newest and leads there. Look for the flames on the building in the middle of `out/check-fire/fire-breaks-out.png` and `fire-day-after.png`.
- Floods along the river only: `npm run -s check -- flood` presses Flood in a river town (seed 45) and in one far from any river (seed 14), and proves what each chronicle row says. Look for the town by the water in `out/check-flood/flood-river.png` and for open country in `flood-clear.png`.
- Loads over the river: `npm run -s check -- crossing` watches an hour of seed 45 minute by minute and proves that carriers cross by the bridge, one tile a minute at most. Look for a carrier with its load on the bridge, water on both sides, in `out/check-crossing/crossing-bridge.png`.
- The grain harvest, or with `--crop vegetables` the vegetables': `npm run -s check -- harvest` opens the morning seed 42's crop stands ripe, clicks a field and proves that the inspector counts the cutting up until the field lies bare. Look for the farmer beside the selected field in `out/check-harvest/harvest-cutting.png`.
- Children on the map: `npm run -s check -- children` finds every child the HUD counts, follows one, and proves that none is out at midnight. Look for the small sprites among the houses in `out/check-children/children-noon.png`.

## Run the gate's browser checks

`npm run browser-checks` (the gate step of that name) runs them all in one server and one browser, and ends with the seconds each took and why the failed ones failed. Repeat one alone with its own script, such as `npm run check-well`; frames land in `out/`.

To add a check to the gate, write its script as `scripts/checks.d/README.md` says and add its command, `"npx tsx scripts/check-<name>.mjs"`, to `browser-checks` in `package.json`. Export `measuresRealTime = true` only when it judges frames, seconds or memory: such a check runs alone, the others side by side. Every page draws 4 frames a second, which keeps the session within the 4 cores a gate may use; export `fps` when the check needs more. Wait for game ticks or for what the page shows (`scripts/play.mjs`), never for a fixed time.

## Stop at a moment in your own script

`await window.Hollowmere.pauseAt(tick)` in the page lets the town run, at the speed the speed bar is set to, and pauses it on that sim tick (one tick is one game minute, tick 0 is Y1 M1 D1 00:00). It resolves with the tick the town is really at once the frame, HUD, inspector and chronicle show that moment, so take the screenshot straight after it, with no sleeps. Call it before you press the speed button; a town already on that tick stays there. It rejects for a tick gone by, when the town leaves the tick before it is drawn, and on a hidden page, which draws no frames. A Playwright script plays with `scripts/play.mjs`: `playTo` a tick, `playOn` some minutes, `playUntil` the page shows something, `settled` after a click.

## Done when

You read the report and looked at the screenshots, not only the exit code, and `wololo verify` is green.
