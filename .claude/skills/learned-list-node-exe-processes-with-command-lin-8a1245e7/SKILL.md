---
name: learned-list-node-exe-processes-with-command-lin-8a1245e7
description: List node.exe processes with command lines on Windows (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# List node.exe processes with command lines on Windows

To list running node.exe processes and their command lines on Windows, run this from the Bash tool (Git Bash) with the whole PowerShell command in single quotes: powershell -NoProfile -Command 'Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "node.exe" } | Select-Object ProcessId,CommandLine | Format-List'. Pitfalls: Git Bash mangles double-quoted $_ and nested quotes, so do not hand-escape a long one-liner in double quotes; do not put single quotes inside the single-quoted block. Use Win32_Process, not Get-Process, because only CimInstance exposes CommandLine. An empty result means no node.exe is running; that is not an error. Do not kill processes you did not start to clear them; report the PIDs to the human first.
