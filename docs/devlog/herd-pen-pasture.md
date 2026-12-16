# The herd goes out to pasture by day and home to its pen at night

At Y1 M1 day 2 the settlers' cows, sheep and chickens stood in one clump by
the hunter's lodge all day: the herd walked between random spots of a 5x4 pen
and never left it. The brief wants herds that graze a pasture and go home at
night.

## Change

`src/worker/render-livestock.ts` (the herd is drawn from the economy's head
counts there; `src/sim/animals.ts` holds only the wild animals):

- `choosePasture` picks a 6x5 patch of clear land (no building, camp tile,
  field, road or water) one or two open tiles beside the pen, with the fewest
  trees, inside the screen rows and columns the opening view shows.
- Each head lies in the pen until dawn, leaves between 06:00 and 07:00, walks
  out a tile per 8 game minutes, grazes on the pasture (a new spot every
  100-180 minutes), and starts home between 16:45 and 17:15. A head that is
  mid-walk finishes that walk first, then stands for 24 minutes before
  turning, so it never steps straight back onto the tile it just left. It lies
  down in the pen after 20:00. The longest walk between the two is 22 tiles,
  so every head is out by 10:00 and lying in the pen by 21:50. Without room
  for a pasture the herd grazes in its pen as before.
- Pens and pastures are now also kept within 8 screen columns of their anchor
  (`PEN_MAX_SIDE`), so the opening view, which frames buildings and villagers
  only, does not cut them off at the side.

## Verified

- `tests/worker/render-livestock.test.ts`: in the pen and resting at 02:00,
  05:00, 22:00 and 23:59, on the pasture at 10:00, 12:00 and 15:00 (days 1, 2,
  3 and 40); one tile at a time, drawn walking whenever a head moves, over
  three days; `choosePasture` stays off buildings, water and trees.
- `tests/worker/render-state.test.ts`: the live seed-42 worker over days 2 to
  4. Every night's beds lie in one pen-sized patch, no head is in it at noon,
  and each head rests from 23:00 until 02:00 without moving.
- A watched sequence, seed 42, Y1 M1 day 4 (`npm run screenshot -- --seed 42
  --day 3 --hour H --zoom 1`):

| 05:00 in the pen | 07:00 heading out | 12:00 on the pasture | 19:00 back home |
| --- | --- | --- | --- |
| ![](herd-day-h5.png) | ![](herd-day-h7.png) | ![](herd-day-h12.png) | ![](herd-day-h19.png) |

## Not done

There is no fence or pen art, so neither the pen nor the pasture has a drawn
edge. The herd's position is the only thing that shows where they are.
