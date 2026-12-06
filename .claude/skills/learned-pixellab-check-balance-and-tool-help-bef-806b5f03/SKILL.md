---
name: learned-pixellab-check-balance-and-tool-help-bef-806b5f03
description: PixelLab: check balance and tool help before generating (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# PixelLab: check balance and tool help before generating

PixelLab MCP tools are paid and non-blocking. Before any generation, call mcp__pixellab__get_balance once to confirm credits. Then call mcp__pixellab__search_help with tool set to the exact tool name (for example create_character) to read its options and prices by size. The help call is free, so use it instead of guessing parameters. Generation tools return job IDs, not results: check them with mcp__pixellab__list_jobs or mcp__pixellab__wait_for_jobs, and use mcp__pixellab__cancel_job if a job is no longer needed. Do not repeat get_balance or search_help for the same tool within one task; reuse what you already read. Pixel-level edits are free through mcp__pixellab__pixelart_workbench, so prefer it for small fixes over regenerating.
