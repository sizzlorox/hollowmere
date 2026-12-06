---
name: learned-get-the-diffstat-for-a-change-without-gu-58fa9bdc
description: Get the diffstat for a change without guessing SHAs (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Get the diffstat for a change without guessing SHAs

Use this when you need to know how much a branch or task changed.

Do not paste a commit SHA from memory or from a log. Resolve the base first:

  base=$(git merge-base HEAD main)
  git diff --stat "$base"...HEAD | tail -n 20

For the summary line only: `git diff --shortstat "$base"...HEAD`.
For uncommitted work add `git diff --stat` (working tree vs index) and `git diff --stat --cached` (staged).

Checks:
- If git says "bad revision" or "ambiguous argument", the SHA was wrong. Re-run the merge-base line instead of editing the SHA by hand.
- `tail -n N` needs a number; use a count large enough to show the total line.
- Run from the repo root. On Windows use Git Bash, not PowerShell, so the $(...) form works.
- Read-only: this command changes nothing.
