---
name: learned-pixellab-art-budget-check-balance-log-ev-89284359
description: PixelLab art budget: check balance, log every batch (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# PixelLab art budget: check balance, log every batch

Art budget ledger: docs/devlog/art-budget.md. Do not re-read the whole file. Read the Stop rules section (top ~40 lines) and the last 5 Ledger rows; that is all you need to start. Before any PixelLab paid batch, call get_balance and price the batch with docs/art/pixellab-tools.md (free pixelart_workbench and vfx_workbench cost 0). Stop and block for a human if a batch is over 50 generations, or if it would leave the balance under the 400 floor (unless the ledger says the floor was lifted for your task). Block with: wololo task block <id> --on human --reason with the batch size and what it is. After the batch, append ONE row at the end of the Ledger table, with the balance read back from get_balance after the batch (not your estimate). Note any charge that differs from the quote. Add the row with the Edit tool, anchored on the last row, not sed or a script. Keep the same column count and do not put raw pipe characters in cell text.
