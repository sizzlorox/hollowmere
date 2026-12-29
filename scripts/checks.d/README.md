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
- The script exports `run(argv, open)`: it opens its pages with
  `const harness = await open()`, throws an Error that says what is wrong, and
  ends with `await runAsScript(import.meta.url, run)` (`scripts/is-main.mjs`).

## Several in one browser

`npx tsx scripts/browser-checks.mjs fire flood` runs the named checks in one
server and one browser. It knows no check by name: what a check needs of the
session, its script exports.

- `measuresRealTime = true`: it judges frames, seconds or memory, and has the
  browser to itself. The others run side by side.
- `fps = 18`: the frames a second its pages may draw. Without it they draw 4,
  which keeps software GL within the 4 cores a gate may use.

## In the gate

- A gate step names the script file itself (`npx tsx scripts/<file>.mjs`): the
  gate's ratchet guards only the files a step names. The `check-*` scripts in
  `package.json` are the ones existing gate steps run by that name.
- A step that runs a session gives it those commands, each in quotes:
  `npx tsx scripts/browser-checks.mjs "npm run check-well" "npx tsx scripts/check-fire.mjs"`.
