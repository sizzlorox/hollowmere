# Season shots and the provenance audit

Two repeatable checks behind [24-final.md](24-final.md).

## `npm run season-shots`

Captures the frames in `scripts/season-shots-plan.js` into `docs/devlog/24-seasons/`
through the screenshot harness (`scripts/screenshot.mjs`, one dev server and one browser
for all frames), then fails if `window.Hollowmere.placeholderCount` is non-zero, or not
reported, in any frame. A full run takes about 2 minutes.

```
npm run season-shots                                   # all 10 frames
npm run season-shots -- --only night,panel-chronicle   # a subset
npm run season-shots -- --out out/shots                # elsewhere
```

| Frame | Date (seed 42) | What it shows |
|---|---|---|
| `season-spring.png` | day 405, 12:00 | spring at midday, year 1 |
| `season-summer.png` | day 495, 12:00 | summer at midday |
| `season-autumn.png` | day 585, 12:00 | autumn at midday |
| `season-winter.png` | day 675, 12:00 | winter at midday, snow on the ground |
| `night.png` | day 495, 23:00 | night lighting |
| `villagers-working.png` | day 135, 10:00, `--select villager:4 --zoom 3` | Elric at the herbalist, close up |
| `panel-inspector.png` | day 495, 12:00, `--select villager:3` | the inspector on Doireann |
| `panel-chronicle.png` | day 495, 12:00, `--panel chronicle` | the chronicle |
| `panel-statistics.png` | day 495, 12:00, `--panel statistics` | the statistics charts |
| `panel-overlay-fertility.png` | day 495, 12:00, `--debug fertility` | the fertility overlay |

The working-villager frame is in year 0 because in year 1 no villager is visible out at
work (bug 2 in 24-final.md). That bug is gone: the re-run frames show villagers in town in
year 1. The frame stays in year 0, so it can still be compared with doc 24's.

**Re-run on the final sim (2026-12-09, commit a59c18a):** `npm run season-shots -- --out
docs/devlog/33-seasons`, exit 0 in 1 min 21 s: 0 placeholders in 10 of 10 frames. The table now
also counts stand-in frames (8 to 14 a shot, 110 in all, from the 106 stand-in manifest entries).
Frames are in [33-seasons](33-seasons/), the verdicts are in
[29-acceptance-final.md](29-acceptance-final.md) ("UI and headless re-verification"), and doc
24's frames are kept as they were. **Re-shot on 2026-12-17** (commit 700ff5c), after the
renderer changes: see [33-seasons.md](33-seasons.md).

`npm run screenshot` gained `--zoom Z`. It wheels the camera to integer zoom Z over the canvas
centre before the capture. Every capture now also prints the frame's placeholder count.

**The check fails when it should.** I took `assets/manifest.d/animals.json` out and ran
`--only villagers-working`: `villagers-working: 3 placeholders drawn`, exit 1. With
`trees.json` taken out instead, the count stayed 0. Every tree on seed 42's map is a pine,
and the slice's `tree/pine/mature/Summer` covers every pine stage and season through the
stage and season fallbacks (`src/renderer/game-id.ts`). So a zero means no entity lacks art
after fallbacks. It does not mean every stage and season has its own art.

### Which keys each shot drew (2026-12-15)

Each frame now also reports *which* keys it drew, not only how many:
`window.Hollowmere.placeholderKeys()` and `standInKeys()` (draws per manifest key in the last
frame, `src/renderer/game-id.ts`). A full run writes the table at the end of this doc (between
the markers; the notes here are kept) and the raw results to `season-shots.json`. The check
(`checkShots`, `scripts/season-shots-plan.js`) fails on:

- any placeholder (the coloured iso diamond drawn when no manifest art resolves): a
  placeholder is never flagged, so any placeholder fails, and the error names the key that had no art;
- a count or key list the page did not report, or keys that do not add up to the count;
- a key drawn as a stand-in that the manifest does not have, or does not flag `"standIn": true`.

Flagged stand-ins are drawn and listed, not hidden and not failed. `npm run validate-art --
--shots docs/devlog/season-shots.json` runs the same check on the committed results against
the current manifest, so a manifest change that unflags or drops a key seen on screen fails
until the set is re-shot. `tests/manifest-validate.test.ts` runs that on the committed file and
checks that the table below is exactly what the run wrote.

The seed-42 set draws villager outfit variants (madder, moss, woad) and some workshop
buildings (charcoal kiln, Winter bloomery, herbalist, smithy, tailor, tanner) as stand-ins. No
elder or child is on screen in these frames, so their stand-ins do not appear in the table.

## `npm run audit-provenance`

1. Every manifest entry's `pixellab.id`, and the style reference's, must appear in one of
   two places:
   - `docs/devlog/art-budget.md`, in full or as the 8-character id the ledger writes, as a
     whole word;
   - an `mcp__pixellab__*` tool call or its result in a session transcript: the `*.jsonl`
     files under `~/.claude/projects/*v-sim-v2*`, or `--transcripts <dir>`.

   An id mentioned anywhere else in a transcript, such as an agent reading
   `manifest.json`, does not count (`scripts/provenance.js`, `tests/art/provenance.test.ts`).
2. `npm run validate-art` must pass.

The run behind [24-final.md](24-final.md), with the manifest as it was at the time (it now has
693 asset entries and 106 stand-ins, see [m8.md](m8.md)):

```
audit-provenance: 260 transcripts under C:\Users\…\.claude\projects (*v-sim-v2*), 671 ids in PixelLab calls
audit-provenance: 649 entries: 388 named in docs/devlog/art-budget.md, 261 more found in PixelLab calls, 0 unproven
audit-provenance: validate-art passed
  manifest OK: 648 asset(s), every entry traced to PixelLab
audit-provenance: PASS
```

That is the run after the damaged/Winter art (24-final.md, "Art gaps fixed"): 24 new entries,
all named in the ledger. The ledger alone names 388 of the 649. The other 261 are animation and state job ids that
the ledger only summarises ("ids in `buildings-a.spec.json`"). Without the transcripts, for
example on CI, those 261 fail. That is deliberate: no other record proves them.

Derived entries (villager variants and work sheets, `chargedGenerations: 0`) carry the id of
the PixelLab sheet they were derived from. The audit proves that the source sheet is real;
`validate-art` checks the derivation recipe.

<!-- season-shots table: written by npm run season-shots, do not edit by hand -->
## Placeholders and stand-ins on screen (`--set seasons`)

Written by `npm run season-shots -- --set seasons` from what the renderer drew in each
saved frame: `window.Hollowmere.placeholderCount` / `placeholderKeys()` (the coloured iso
diamond drawn when no manifest art resolves: never allowed) and `standInCount` /
`standInKeys()` (art flagged `"standIn": true` in the manifest: made without a paid
PixelLab generation, drawn and listed, not hidden; scripts/stand-ins.js).
`npm run validate-art -- --shots <this file>.json` re-checks the keys against the manifest.

Unflagged placeholders: **0** in 10 shots: **PASS**

| Shot | Unflagged placeholders | Stand-in frames | Stand-in keys drawn (frames) |
|---|---|---|---|
| season-spring | 0 | 9 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1 |
| season-summer | 0 | 10 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/charcoalKiln/active/Summer` x1 |
| season-autumn | 0 | 10 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/charcoalKiln/active/Summer` x1 |
| season-winter | 0 | 15 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `building/tanner/active/Winter` x2, `animation/villager_madder/idle` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/bloomery/active/Winter` x1, `building/charcoalKiln/active/Winter` x1, `building/herbalist/active/Winter` x1, `building/smithy/active/Winter` x1, `building/tailor/active/Winter` x1 |
| night | 0 | 1 | `building/charcoalKiln/active/Summer` x1 |
| villagers-working | 0 | 7 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_madder/idle` x1, `animation/villager_moss/idle` x1, `animation/villager_moss/walk` x1 |
| panel-inspector | 0 | 10 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/charcoalKiln/active/Summer` x1 |
| panel-chronicle | 0 | 10 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/charcoalKiln/active/Summer` x1 |
| panel-statistics | 0 | 10 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/charcoalKiln/active/Summer` x1 |
| panel-overlay-fertility | 0 | 10 | `animation/villager_madder/walk` x2, `animation/villager_woad/walk` x2, `animation/villager_base/farm` x1, `animation/villager_madder/build` x1, `animation/villager_moss/build` x1, `animation/villager_moss/walk` x1, `animation/villager_woad/build` x1, `building/charcoalKiln/active/Summer` x1 |

### Flagged stand-ins on screen: 16 keys

| Flagged stand-in | Frames | Shots |
|---|---|---|
| `animation/villager_base/farm` | 7 | season-spring, season-summer, season-autumn, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `animation/villager_madder/build` | 7 | season-spring, season-summer, season-autumn, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `animation/villager_madder/idle` | 2 | season-winter, villagers-working |
| `animation/villager_madder/walk` | 18 | season-spring, season-summer, season-autumn, season-winter, villagers-working, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `animation/villager_moss/build` | 8 | season-spring, season-summer, season-autumn, season-winter, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `animation/villager_moss/idle` | 1 | villagers-working |
| `animation/villager_moss/walk` | 9 | season-spring, season-summer, season-autumn, season-winter, villagers-working, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `animation/villager_woad/build` | 8 | season-spring, season-summer, season-autumn, season-winter, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `animation/villager_woad/walk` | 18 | season-spring, season-summer, season-autumn, season-winter, villagers-working, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `building/bloomery/active/Winter` | 1 | season-winter |
| `building/charcoalKiln/active/Summer` | 7 | season-summer, season-autumn, night, panel-inspector, panel-chronicle, panel-statistics, panel-overlay-fertility |
| `building/charcoalKiln/active/Winter` | 1 | season-winter |
| `building/herbalist/active/Winter` | 1 | season-winter |
| `building/smithy/active/Winter` | 1 | season-winter |
| `building/tailor/active/Winter` | 1 | season-winter |
| `building/tanner/active/Winter` | 2 | season-winter |
<!-- end season-shots table -->
