# 76: Fields rest in winter

Seed 42, day 1010, 09:00, -6 °C and snow: 15 of the 21 workers held a job on a
snowed-over field, while the smithy, tannery, tailor and potter stood empty.

- `economy.ts fieldNeedsHands` says whether a field has work: a crop to tend and
  cut, or a bare field to ready in spring and summer. A cut or fallow field has
  none, and in winter no field has.
- `systems/jobs.ts staffFields` posts no job on a field without work, the way a
  stocked quarry or a fished-out bank posts none. Its farmers take another
  posted job, or haul as labourers when there is none.
- A villager moved from one workplace to another thinks again at once. It used
  to stand where the old job was until its next turn to think.

## The farmer standing idle with grain

It was on its way to the yard. A paused frame draws a carrier in transit as
standing idle (queued: it is a drawing matter). In the sim no load stood still
for as long as 20 minutes in seeds 1, 7, 9 and 42, from day 180 to 360 and from
day 630 to 700, and nobody set off with grain once the fields rested.

## Seen

Same moment after the change, `npm run screenshot -- --seed 42 --day 1010
--hour 9 --speed 3 --watch 30`: nobody on a field; 13 at a bench, 2 at the
woodpile, 1 hunter, 1 miner, and the rest on the road or at the well. The one
`farming` pose left in the watch is the dairy hand.

## Balance

`npm run balance -- --seeds 4 --years 6 --jobs 4`, after the change only (no
run before it to compare with):

| seed | people at year 6 | year it reached 40 | first winter |
|---|---|---|---|
| 0 | 45 | 5 | survived |
| 1 | 42 | 5 | survived |
| 2 | 50 | 4 | survived |
| 3 | 43 | 5 | survived |

- Nobody starved or froze. The 17 deaths: 11 infants, 4 disease, 2 fire.
- No good listed in the report was stuck at zero or unbounded in any seed.
  Bread was at zero in 55.9% of months, leather 41.7%, grain 38.2%.
- M6 reads FAIL in so small a run: 9 of 10 disaster types came up (no famine)
  and no town collapsed. The brief judges M6 on 50 seeds x 50 years.

## Tests

`tests/sim/winter-fields.test.ts` holds it: two winter days, minute by minute.
The recorded towns of `tests/same-towns.test.ts` changed: seeds 1 to 10 end
year 1 with the same people and houses, and food within 0.6%.
