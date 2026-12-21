---
name: learned-read-line-ranges-with-read-edit-with-edi-47f08dce
description: Read line ranges with Read, edit with Edit (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Read line ranges with Read, edit with Edit

Builders keep running `sed -n N,Np <file>` to look at a slice of a source file before editing it. Don't. Use the Read tool with offset (start line) and limit (line count) to view just the range you need. Then change the code with the Edit tool, passing old_string copied exactly from the Read output (strip the line-number prefix, keep indentation). Make old_string unique; if it matches twice, add surrounding lines or use replace_all on purpose. Never edit with sed, awk, a shell heredoc, or a script that writes strings, because they drop backslashes and escapes. Read a file once per edit session; you don't need to re-read after a successful Edit. Run `wololo check` after the edit.
