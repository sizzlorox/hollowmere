# 59. The founders' campfire goes out

A player asked why there is always a fire in the middle of the town. It burned for the whole game,
long after the last tent was struck. Now it is the camp's hearth and goes out with the camp.

Seed 42, clock stopped:

| | Before | After |
|---|---|---|
| Autumn, day 200, no tents | ![](campfire/before-day200.png) | ![](campfire/after-day200.png) |
| Winter, day 290, no tents | ![](campfire/before-winter-day290.png) | ![](campfire/after-winter-day290.png) |

The fire going out: [day 129, 10:00](campfire/1-lit-day129.png), one tent left, lit;
[day 129, 17:00](campfire/2-embers-day129.png), the last tent struck, embers;
[day 130](campfire/3-cold-day130.png), cold.

The villager next to the pit is passing: the yard is two tiles away, and haulers cross the camp to
it on a two-hour round, so a shot on the hour finds the same one each time. Followed minute by
minute on day 200, he walks over the tiles by the pit without a stop.

## Rules

`src/sim/systems/campfire.ts`; the renderer gets the result as `camp.fireState`.

- **Lit** while anyone camps: lives in a tent, has no home, or has a home that is not standing yet.
- **Embers** for 10 game hours (`campfire.emberHours` in `data/sim.json`) after the last of them has
  a finished house: no flame, a little smoke from the coals.
- **Cold** from then on: ash and ring stones, no smoke.
- **Lit again** if someone has to camp: a migrant without a house, or a family whose house is being
  rebuilt in stone and who finds no room elsewhere. In seeds 42 and 3 the last tent is struck on day
  129, migrants pitch two on day 150, and the pit is cold for good from day 193. Checked every hour
  for nine years, the fire was lit exactly when a tent stood; the 15 and 11 stone rebuilds in that
  time needed no tent.

The camp fire only ever warmed campers, so nobody has a reason to walk to a cold pit: the test
checks each hour that no villager's home tile is at the camp while it is cold.

The moment the fire went out is saved. A save from before this loads with a cold pit when nobody
camps, and a lit fire when someone does.

The stone ring is new PixelLab art (5 generations, `assets/manifest.d/campfire-pit.json`). It also
lies under the flames of the lit fire, so no ring appears from nowhere when the fire dies.

**Smoke after a skip.** Opening a date or loading a save left the old moment's smoke hanging for
three seconds, here over a cold pit. The smoke field now drops its puffs when the clock goes back or
skips a day (`SmokeField.at`).

## Checks

- `tests/sim/campfire.test.ts`: seed 42 from day 1 through lit, embers, cold and lit again; saving
  and loading in between; old and malformed saves; a family camping out the rebuilding of its house.
- `tests/same-towns.test.ts` was recorded again because the save has a new `campfire` part. Without
  that part all 20 saves (seeds 1-10, day 30 and year 1) hash to the old values: town life is the same.
- `tests/sim/camp.test.ts`: flame, pit and smoke in each state. `tests/art/campfire-pit.test.ts`:
  only the coals change when the pit goes cold. `tests/renderer/smoke-plume.test.ts`: the skip.

## Not done

- The cold pit is never cleared away or built over: the council still keeps the camp ground free.
