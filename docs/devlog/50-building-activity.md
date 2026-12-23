# 50: what each building is doing now

BRIEF: "for any building, its workers, its stock and what it is doing now". The
building inspector had the first two. It now has a **Doing** line, derived from
sim state on every read (`src/worker/building-activity.ts`).

| Building | Line |
| --- | --- |
| Workshop at work | `splitting logs into firewood, 89%` (adds `(workers away)` at night) |
| Short of an input | `waiting for flour` |
| Full store | `enough flour in store; readying a load for the yard` |
| Workplace without staff | `no worker` |
| Site waiting for materials | `under construction: 4/20 logs, 0/10 planks delivered` |
| Site being built | `under construction: building, 68%` (`no builder`, `builder away`, `stopped by frost`) |
| Repair | `under repair: 3/7 planks, 0/4 stone delivered` |
| House | `hearth lit`, `hearth cold: no firewood`, `hearth out until winter` |
| Field | `growing grain, 59%`, `bare until the spring sowing` |

Evidence: `tests/inspector.test.ts`, and seed 42 at 10:00 on two days:

- `50-building-activity-site.png`: day 120, a wooden house going up.
- `50-building-activity-waiting.png`: day 495, a staffed bakery out of flour.

Known limit: the economy produces per standing workshop and does not look at
staffing, so goods of an unstaffed workshop can still rise while its line
reads `no worker`. Recipe progress is also kept per town, so two workshops of
one kind show the same percentage.
