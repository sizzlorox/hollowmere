# Tick 0 and the first week, with the UI panels

The seasonal sets (`24-seasons/`, `33-seasons/`) are from year 2 and later.
This set is the opening, seed 42, from the founding tick to day 7. It is
also where the opening looked worst. Before this change:

- **HUD**: every system's debug line ran together, clamped to two lines,
  and ended in `…`. The date, population and food were cut off behind the
  camera, sprite and controls text.
- **Statistics**: the first sample was taken on tick 1 by the month hook,
  so the founding state was never recorded. Each chart showed "2 samples"
  with both axis ends labelled `Y1 M1`.
- **Chronicle**: the council's monthly `Defer woodcutter, mill, dairy,
  potter, herbalist, tailor, smithy` entry printed seven reasons. That
  filled the panel below the two orders that matter.

## What changed

- **HUD** (`src/renderer/hud.ts`): there are now two rows, and each fits one
  line at 1280 px. Row 1 is the status: date · season · time · °C and
  snow/rain · people · food · buildings · animals · trees. Row 2 is the
  controls. The debug lines (camera, sprites, fps, particles, overlay ranges)
  sit behind the <kbd>`</kbd> key. There is no line clamp and no ellipsis.
  Systems report the status through a new optional `RendererSystem.onStatus`
  hook; `onOverlay` lines are now the debug detail.
- **Statistics**: the worker records a sample at tick 0. Worker `onInit`
  hooks now run after day 0's climate and ecology are set, so that sample
  reads day 0's temperature, not 0 °C. While the history spans less than a
  month, the axis is labelled by day (`Y1 M1 d1` to `Y1 M1 d7`). A
  one-sample chart names its one date instead of the padding months either
  side. The line charts' footnote reads "each month since the founding, and
  today" instead of a debug count ("2 samples, monthly from tick 0").
- **Chronicle**: a deferral's reasons fold behind `why (N)`. An order's
  reasons still print in full. The panel no longer redraws when its entries
  have not changed, so an opened `why` stays open.

## The set

`npm run season-shots -- --set opening` writes to `tick0-first-week/`. The
frame list is `openingShots` in `scripts/season-shots-plan.js`. Run on this
change: 9 frames, 0 placeholders in every frame, 6 stand-in frames per shot.

| Frame | What it shows |
| --- | --- |
| [tick0-camp](tick0-first-week/tick0-camp.png) | Tick 0, day 1 00:00: the eight settlers, three tents, the cart stockpile and campfire at night, falling snow. HUD: `0 buildings`, `8 people`, `food 2000 kg`. Chronicle: "No events yet." |
| [tick0-statistics](tick0-first-week/tick0-statistics.png) | Tick 0, statistics panel: one sample per chart, axis `Y1 M1 d1`, footnote "each month since the founding, and today". The temperature point (−3°) matches the −2.7 °C headline. |
| [day1-morning](tick0-first-week/day1-morning.png) | Day 1 09:00 in daylight: the camp, the house and hunter lodge the council ordered, chimney smoke. |
| [day1-inspector](tick0-first-week/day1-inspector.png) | Day 1 09:00, inspector on Branwen (`villager:1`): Goal work, Plan "work at job", Work hunterLodge, needs 96 to 100%. |
| [day2-working](tick0-first-week/day2-working.png) | Day 2 10:00, zoom 3 on Alden (`villager:0`): the inspector reads Goal work, "work at job", hunterLodge. On screen the camera centre is the campfire smoke and a tree; his work is not readable from the picture (bug 2). |
| [day4-chronicle](tick0-first-week/day4-chronicle.png) | Day 4 12:00, chronicle: "Council orders build-house: the camp needs shelter first" and "build-hunterLodge: the camp needs food first", each with its reasons, then the Defer entry on one line with `why (7)`. |
| [day7-statistics](tick0-first-week/day7-statistics.png) | Day 7 12:00, statistics: lines from tick 0 to now, axis `Y1 M1 d1` to `Y1 M1 d7`. Mood 100% to 88%, temperature −3° to −4.4 °C, population flat at 8. |
| [day7-overlay-jobdemand](tick0-first-week/day7-overlay-jobdemand.png) | Day 7 12:00, the jobDemand debug overlay tinting the tiles round the camp. |
| [day7-evening](tick0-first-week/day7-evening.png) | Day 7 20:00: dusk tint, lit house window, chimney smoke. |

Every frame shows the HUD on two rows, ending at y = 54, above the toolbar
(top 78). On a live page at 1280 and 1024 wide, `#hud` reported
`scrollHeight <= clientHeight` (nothing clipped) and no `…`. <kbd>`</kbd>
opened 15 debug rows and closed them again (scratch script
`out/t0/hud-live.mjs`).

The wololo app steps (`app`, `app-day495-work`, `app-day495-work-running`)
write their frames to the main checkout's `.wololo/state/shots`, which every
worktree shares. Frames there from a build without this change still show the
old one-line debug HUD ending in `trees…`. When this branch ran all three steps
(`wololo verify --step <name>`), every frame from tick 0 to t30s showed the
two-row HUD with no ellipsis. Day 495 at 10:00 reads
`Year 2 M5 day 16 · Summer · 10:00 · 20 °C · 17 people · food 1682 kg ·
19 buildings · 295 animals · 20175 trees`. Its statistics footnote reads "each
month since the founding, and today", and the Defer entry folds to `why (1)`.

## Bugs found, not fixed here

1. **Six of eight settlers do not work in week one.** On seed 42, render
   state at day 1 to day 7: only Alden and Branwen are "work at job" (hunter
   lodge). The other six are `idle` until day 3, then "look for work" through
   day 7. (Queued.)
2. **The close-up does not show work.** Alden's work at the hunter lodge has
   no on-screen action in the zoomed frame; only the inspector says he is
   working. The Done criterion "villagers doing visible work" is **not
   evidenced** for the first week by this set. (Queued.)
3. **Snow on the ground at Y1 M1 "Spring".** The plan's next step owns this
   ("Update the Y1 M1 snow check").
4. **Temperature chart subtitle** reads "season 0, day 7" (0-based season
   index), not "Spring". (Queued.)
