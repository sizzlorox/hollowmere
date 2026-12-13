---
name: learned-load-and-run-wololo-gate-before-merging-34496859
description: Load and run wololo_gate before merging (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Load and run wololo_gate before merging

wololo_gate is a deferred MCP tool. Its schema is not loaded until you fetch it, so calling it directly fails with InputValidationError. Step 1: ToolSearch with query "select:mcp__wololo__wololo_gate". Step 2: call mcp__wololo__wololo_gate with {}. Fetch the schema once per session; after that the tool is callable directly.

Run wololo_verify first so failures show up before the gate. Merge only when the gate reports a pass. If it is red, fix the cause and run the gate again. Never weaken a test, rule or rubric to turn it green. If you cannot get it green, say so in your report and do not merge.
