# Registered checks

One file per check. `npm run -s check -- <name> [flags]` runs `<name>.json`;
`npm run -s check` lists them all.

```json
{ "run": "scripts/check-fire.mjs", "args": ["--out", "out/fire"], "about": "What it proves, in one line" }
```

- `run` is a script in `scripts/`. `args` (optional) are its own flags; the
  ones given on the command line follow them. The same script with other flags
  is another check: give it a file of its own.
- Add a check by adding its file, never a script in `package.json`.
- A gate step names the script file itself (`npx tsx scripts/<file>.mjs`): the
  gate's ratchet guards only the files a step names. The `check-*` scripts in
  `package.json` are the ones existing gate steps run by that name.
