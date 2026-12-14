---
name: learned-node-process-lookup-and-wololo-gate-load-0cdf6184
description: Node process lookup and wololo_gate loading on Windows (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Node process lookup and wololo_gate loading on Windows

Two steps keep repeating. Both are short.

(1) Finding node processes on Windows. Run PowerShell through the Bash tool with -NoProfile. Use Get-CimInstance Win32_Process filtered on Name = 'node.exe', and select ProcessId and CommandLine. Read CommandLine before you act. Other worktrees run their own vite and dev servers, so do not stop a node process you did not start. Pitfall: nested quotes break the command. Keep the -Filter value in single quotes inside the double-quoted argument, and avoid unescaped slashes in Where-Object regexes.

(2) Calling wololo_gate. Its schema is deferred. Call ToolSearch with query select:mcp__wololo__wololo_gate first. Calling it directly fails with InputValidationError. Run the gate only after wololo verify is green. Merge only when the gate exits 0. Never edit a test or rule to get past it.
