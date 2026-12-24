# Hollowmere

A medieval town-building sim in the browser: villagers farm, fell trees, fish, brew ale, trade and survive the winters on their own while you watch and guide the town.

**Play it: https://sizzlorox.github.io/hollowmere/**

## Built by wololo

Hollowmere is being built by [wololo](https://github.com/sizzlorox/wololo), a coding harness for AI agents, with almost no hand-written code. A human wrote the brief ([BRIEF.md](BRIEF.md)); wololo's autopilot turned it into a plan and works through it on its own:

- **Builder agents** take one step each, test first, in parallel worktrees.
- **Verifier agents** then play the game in a real browser, hunt for bugs, fix them and loop until the gate passes.
- **The gate** ([wololo.config.json](wololo.config.json)) decides every merge: unit tests, browser checks of what a player actually sees, and a ratchet that refuses any change that weakens a test.
- **Gap reviews** compare the game with the brief and queue what is still missing.
- **Learning:** wololo turns workflows agents keep repeating into skills, and bugs any app could have into probes every project checks from then on.

Every merge to `master` is deployed here automatically, so the game you play is what the agents shipped. The devlog in [docs/devlog](docs/devlog) shows each step with its screenshots.

## Run it locally

```sh
npm ci
npm run dev
```
