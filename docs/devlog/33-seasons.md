# 33: the four-season set, re-shot on 2026-12-17

The frames in [33-seasons](33-seasons/) were first taken on 2026-12-09 (commit a59c18a, see
[season-shots.md](season-shots.md)). Since then the renderer changed: livestock pens, camera
framing, panels folded off the town, water, cliffs, tree density near the camp, and indoor work.
This re-shoot takes the same frames on commit 700ff5c.

```
npm run season-shots -- --out docs/devlog/33-seasons   # exit 0, 1 min 22 s
npm run check-layout                                   # exit 0, 1 min 15 s, 20 of 20 states clear
npm run screenshot -- --day 1100 --hour 12 --panel statistics --out docs/devlog/33-seasons/year4-statistics.png
```

## Frames

Seed 42. The four seasons are all in year 2, at midday:

- [spring](33-seasons/season-spring.png), [summer](33-seasons/season-summer.png),
  [autumn](33-seasons/season-autumn.png), [winter](33-seasons/season-winter.png)
- [night](33-seasons/night.png) (Y2 M5, 23:00): lit windows and chimney smoke
- [villagers-working](33-seasons/villagers-working.png) (Y1 M5, zoom 3): Elric at the herbalist
- panels: [inspector](33-seasons/panel-inspector.png), [chronicle](33-seasons/panel-chronicle.png),
  [statistics](33-seasons/panel-statistics.png), [fertility overlay](33-seasons/panel-overlay-fertility.png)
- [year4-statistics](33-seasons/year4-statistics.png) (Y4 M1): not part of the set; re-taken with the command above

I opened every frame. Compared with the 2026-12-09 set:

- The chronicle, statistics and overlay panels are folded by default. The town is framed in the
  middle of the canvas and no panel covers it. In the old frames the chronicle and the charts
  covered the lower half.
- The town is laid out along roads, and livestock graze east of it. No pen is in frame at Y2.
  The old frames had a stone-wall band across the land. It is gone.
- Winter has snow on the roofs and ground. Some roofs have holes: the storm on Y2 M4 damaged
  them (it is in the chronicle).
- Crafters stand at their workshop doors in the bench pose. Each panel draws its own content.

I found no visible regression, so this step changed no code.

## Placeholders and stand-ins, honestly

The run drew **0** placeholders in 10 of 10 frames. A placeholder is the coloured iso diamond
drawn when no manifest art resolves.

Update 2026-12-21: the latest seasons run (after task 50 replaced every stand-in with real
PixelLab art) counted **0** stand-in frames from **0** stand-in keys (the table is in
[season-shots.md](season-shots.md)), so the M7 "no placeholders" criterion passed for final art
too ([art-budget.md](art-budget.md)).

Update 2026-12-24: the manifest now holds **42** stand-in manifest entries
(`node scripts/validate-manifest.js`), all worn-earth edges of natural dirt laid by a script from
two PixelLab tiles ([54-smoke-and-dirt.md](54-smoke-and-dirt.md)). The seasons run above is older
than these tiles, so it did not count them.

At the time these frames were shot, 106 manifest entries were still stand-ins, and the run
counted 92 frames of them from 16 keys, between 1 and 15 per shot: the madder, moss and woad
outfit walk, idle and build animations; the base villager's farm pose; and the active states of
the charcoal kiln, and in winter of the bloomery, herbalist, smithy, tailor and tanner
([36-stand-ins-confirmed.md](36-stand-ins-confirmed.md)). The frames in this folder still show
that older art.

## Checks

- `npx vitest run tests/manifest-validate.test.ts tests/season-shots-plan.test.ts`: the
  committed table checks clean against the manifest (0 unflagged placeholders) and is exactly
  what the run wrote.
- `tests/docs-devlog-33-seasons.test.ts` checks the numbers in this note against
  `season-shots.json` and the manifest. It also checks that every frame of the set is linked
  and on disk.
