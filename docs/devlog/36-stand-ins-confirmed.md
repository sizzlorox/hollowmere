# 36: the 106 stand-ins are still labelled and cannot pass for real art

The PixelLab credit block still stands (docs/devlog/art-budget.md, "Remaining art": about 940
generations needed, 66.5 left on 2026-12-08). No art was generated for this check. It confirms
that every stand-in still says what it is, and that the validator and the screenshot report
both catch one that does not.

## Count and categories

From `node scripts/validate-manifest.js` on 2026-12-16 (at the time): `manifest OK: 693 asset(s)`,
`stand-ins: 106`.

| Fragment | Category | Stand-ins | How made | pixellab.id |
|---|---|---|---|---|
| `buildings-crafts-care-community.json` | building states of smithy, tradingPost, bloomery, dairy, tailor, potter, herbalist, well, tanner (6 each), charcoalKiln (9), field (7): active 13, damaged 12, abandoned 12, under-construction 11, materials 11, ruin 11 | 70 | another state edited with the free `pixelart_workbench` | the workbench edit's own id; 46 share one with a sibling stand-in, none with a generated entry |
| `villager-variants.json` | child, elder, sick (walk, idle: 2 each); moss, woad, madder outfits (walk, idle, chop: 3 each) | 15 | `scripts/derive-villager-variant.js` from the base villager | the `derivation.from` source's id |
| `villager-work.json` | build, farm, gather, carry for base, moss, woad, madder (4 each) and elder (5) | 21 | the same script, from base idle/chop/walk | the `derivation.from` source's id |
| **total** | | **106** | | |

All 106 have `"standIn": true`, a `standInReason` and `pixellab.chargedGenerations: 0`.

## What the validator now enforces

`scripts/stand-ins.js` `checkStandInIds`, run by `npm run validate-art`, makes sure a stand-in's
`pixellab.id` cannot pass for a paid generation of its own:

- the stand-in states `chargedGenerations: 0`;
- a derived stand-in carries its `derivation.from` entry's id (the source it is traced to), and
  that source must exist; a fresh UUID would look like its own generation, so it fails;
- any other stand-in may not carry the id of a generated (non-stand-in) entry.

Before this step, a stand-in with any well-formed UUID passed. A stand-in that is not flagged
(a `derivation`, or a `pixelart_workbench` building) already failed, and still does.

## Evidence

- `npx vitest run tests/manifest-validate.test.ts tests/art/`: 18 files, 1416 tests pass. The
  new cases fail on the old validator (6 red before the change): chargedGenerations missing, 1
  or `"0"`; a derived stand-in with a fresh id; a derivation from a missing key; a workbench
  building stand-in with a generated entry's id. A new test on the committed four-season set
  checks that `--shots` lists the stand-ins on screen, that the count matches the list, and
  that each listed key is flagged in the manifest.
- Run by hand on a copy of `assets/` with one derived stand-in given a fresh id and one
  workbench building unflagged: `manifest INVALID (6 error(s))`, exit 1. The errors named
  `building/smithy/under-construction/Summer` (unflagged) and `animation/villager_base/build`
  (fresh id), plus the knock-on entries that share or borrow those ids.
- `node scripts/validate-manifest.js --shots docs/devlog/season-shots.json`: `shots OK: 10
  shots, 0 unflagged placeholders`, `stand-ins on screen: 16 key(s)`: villager work and outfit
  animations in every shot except `night` (which shows only the charcoal kiln stand-in), plus the active-state stand-ins of bloomery, charcoalKiln,
  herbalist, smithy, tailor and tanner.

The ledger table in art-budget.md is unchanged and still matches the manifest
(`tests/art/remaining-art.test.ts`).
