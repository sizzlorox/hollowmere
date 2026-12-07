# 26: The brief's civic buildings: school, chapel, burial ground, town board, bridge

BRIEF Construction lists a school, a chapel or gathering hall, a burial ground, a town board and
bridges. None of them was a building type in `data/sim.json` (art-budget.md, 2026-12-07). Now
all five are building types. The council orders each one, builders put it up like any other
site, and it changes the town once it stands (`src/sim/civic.ts`).

| Building | Council orders it when (data/sim.json `civic`) | What it does once standing |
|---|---|---|
| town board (1x1) | population >= 8 | every day, each villager learns the stock levels as `town-board` facts (`stock:<id>`) |
| burial ground (2x2) | 1 or more dead | the dead are buried; until one stands, a town with dead loses 0.05 mood |
| school (2x2) | 3 or more children | children from age 6 to adulthood become educated; educated builders work 25% faster (`skills.educationSpeedBonus`) |
| chapel / gathering hall (2x2) | population >= 20 | the town gathers every 7 days (a `gathering` mood event, 0.3); villagers who meet, meet at a gathering place (bigger affinity gain) |
| bridge (1x1, on water) | population >= 15 and the board knows a one-tile water crossing within 40 tiles of the camp | its river tile becomes walkable (cost 0.75, like a road), and closes again if the bridge is lost |

How the council handles them:
- One of each. None is ordered while one stands or is being built.
- They rank below every resource and housing problem. Among themselves the order is town board,
  burial ground, school, chapel, then bridge.
- Nothing civic is ordered while food runs out within the month.
- Nothing civic is ordered when the board does not post which buildings stand.
- A bridge goes on the crossing the board knows of, and no road is laid onto the river.

## Evidence

**Seed 42, 15 years, the real worker path (council included):**
[26-civic-seed42-15y.txt](26-civic-seed42-15y.txt), made with a scratch harness in `out/`.

- Year 1: the town board (128,128), the burial ground (132,128) and the school (130,123) are
  active.
- Year 2: the bridge over the river at (119,111) and the chapel (131,120) are active.
- All five still stand at year 15. Storms damage them often, and the council orders repairs.
- From year 7, educated villagers appear (7, then 39 by year 15). Year 7 is when the first
  children born in the town reach school age.

**In the running game** (`npm run screenshot`, 0 placeholders):
- [26-civic-town.png](26-civic-town.png), seed 42, day 870, summer. The bridge spans the river at
  the top, the chapel stands at the right of the town, and the burial ground is in front.
- [26-civic-winter.png](26-civic-winter.png), day 1020, winter. The burial ground is under snow,
  and the inspector shows the bridge active at (119,111).

**Tests:**
- `tests/sim/civic-buildings.test.ts`: council demand for each type, every effect, the bridge
  search, the movement grid opening, and the settlement wiring.
- `tests/art/buildings-civic.test.ts`: every renderer stage has an exact key, the locked palette,
  states of each building's own PixelLab object, snow in winter, and ruins lower than the
  building.

## Art

All 25 pictures are PixelLab art. The 5 actives are `create_object_pro_flash` objects (28
generations), made with the locked palette and the shared style crop. The 20 states
(under-construction, damaged, ruin, active/Winter) are `create_object_state` edits of each active
(200 generations). The ledger is in [art-budget.md](art-budget.md). The spec is
`assets/buildings/buildings-civic.spec.json`, and its fragment is
`assets/manifest.d/buildings-civic.json`.

## Known gaps

- `EducationComponent` is not in the save file, so a loaded game forgets which adults are
  educated. Children are educated again the next day the school stands. This gap was already
  there before this step.
- The bridge has one sprite for both river directions.
- `--select building:<id>` does not move the screenshot camera, so the evidence frames use a wide
  zoom-1 view.
