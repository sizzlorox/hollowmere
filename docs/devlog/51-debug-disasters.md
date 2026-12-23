# 51: the debug disaster buttons do what they say

Before, only Fire did anything (it deleted 25% of the food). The rest wrote
"Disaster: storm triggered" with no place to jump to. Now each click goes
through `Settlement.strikeDisaster` and `Disasters.trigger`, which returns the
same effects the natural disaster has.

| Button | What happens to the town |
|---|---|
| Fire | A finished wooden building ignites: wrecked until repaired, its larder and woodpile burnt. It burns 3 days a tile, spreads to neighbours, and wells in reach put it out. With nothing built, the camp burns with a quarter of the stores. |
| Disease | About a quarter of the town falls ill; the outbreak then runs its course (SIR). |
| Storm, Flood | Every standing building loses condition, and part of the standing crop is lost (no crop loss in winter). |
| Cold snap | -20 °C for 3 days, in any season: HUD temperature, villagers' warmth, and people going home to the fire. |
| Wolf attack | The pack takes livestock; with no herd left it takes a villager. |
| Blight | Part of the standing crop is lost (in winter, part of the next one). |

Each row says what it cost and jumps to the tile it struck.

![A clicked fire burning a house, game paused](debug-fire-burning-house.png)
![Every button clicked, with the chronicle rows](debug-disasters-all.png)

## Found on the way: natural fires never burnt anything

The fire grid only marked the 4x4 camp ground as burnable. No building was ever
sited there in seeds 1, 7 and 42 up to day 400, and the `burnBuilding` effect did nothing.
`src/sim/fire-map.ts` now lays the grid over the buildings standing that day,
so natural fires burn real houses too. Natural fires stay rare (their chances
are unchanged), but they now cost the town something. The balance reports in
devlogs 40 and 41 predate this.

Natural fire rows also carried fire-grid coordinates (0..11), so clicking one
flew the camera to the map corner. They now carry world tiles and the real date.

Known limit: the grid is still 12x12 tiles around the camp, so buildings further
out cannot catch fire.
