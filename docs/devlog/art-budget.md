# Art budget ledger (PixelLab)

The running record of every PixelLab generation spent on Hollowmere. **Every art step appends
a row** to the ledger below: date, tool, what was made, generations charged, and the balance
read back from `get_balance` *after* the batch.

## Starting balance (baseline)

Read with `get_balance` on 2026-12-06, before any Hollowmere art was generated:

| Field | Value |
|---|---|
| Plan | Tier 1 (Pixel Apprentice), subscription active |
| `generations_remaining` | **2000** (of `generations_total` 2000; `generations_used` 0) |
| `credits` | $0.00 (no USD fallback, so running out stops generation) |
| Allowance resets | 2026-12-21 |
| Daily bonus | `generations_today` 20 (spent only once the plan allowance hits 0) |

**STARTING BALANCE = 2000 generations.**

## Stop rules (mandatory for every art step)

1. **Before every batch, call `get_balance`** and price the batch (use the costs in
   [docs/art/pixellab-tools.md](../art/pixellab-tools.md), or the free
   `get_pro_flash_capabilities` quote for Pro Flash tools).
2. **A single batch over 50 generations needs a human.** Stop and run
   `wololo task block <id> --on human --reason "batch of N generations: <what>"` first.
3. **The 20% floor is 400 generations** (20% of the 2000 starting balance). If a batch would
   leave `generations_remaining` below 400, stop and `wololo task block <id> --on human` first.
   The allowance refills on the reset date, but the floor stays fixed at 400 until a human
   changes it here.
4. Append a ledger row after every batch with the balance actually read back, not the
   estimate. If the charge differs from the quote, say so in the notes.

## Ledger

| Date | Step | Tool | What | Generations | Balance after |
|---|---|---|---|---|---|
| 2026-12-06 | Lock the art style | `create_image_pro_flash` | style reference `assets/style/reference.png`, 128x128, job `b7ed391c-7b80-4744-8659-7a9ddbbd5538` (quoted 6) | 6 | 1994 |
