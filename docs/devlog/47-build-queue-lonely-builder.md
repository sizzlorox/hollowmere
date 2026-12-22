# Queued houses and fields no longer wait on a builder who never comes

The build queue itself worked: a site advances by a fixed amount per tick with
its builder on it (`construction.ts`), and is done at 1. Most houses and fields
finished within a day of the order. Some sites never started.

## Cause

Company comes only from housemates. A villager living alone, or one whose
social need had sunk low, sought company every waking hour and never went to
work. The job market still gave them a site's only builder's place when they
were the best builder.

## Measured (4 game years, every site a builder could work on)

A stall is 15 or more waking hours without progress. Each one found lasted 407
waking hours, a month, until the next council order reshuffled the builders.

| Seed | Before | After |
| --- | --- | --- |
| 1 | 2 (field d390, charcoal kiln d450) | 0 |
| 7 | 2 (potter d210, charcoal kiln d390) | 0 |
| 42 | 0 | not rerun |
| 12 | 0 | not rerun |
| 3, 5 | not measured | 0 |

## Changed

- `assignJobs(..., lonely)`: a villager with a social need below `LONELY_BELOW`
  takes a builder's place only when nobody else is free.
- `Settlement.lonelyVillagers` judges that need as it stood at the start of the
  hour, so a town loaded mid-hour picks the same builders.

In the browser (seed 1, day 390, 06:00, 3x) the field ordered that day is done
between 10 and 15 s in: 17 of 18 buildings active, then 18 of 18.

## Not changed

Lonely villagers still seek company all day without finding it; they now hold
up a workshop or a field's farming place rather than a building site. The
balance run was not repeated.
