# 41: 500-villager p1 at 60 fps on the 4x-throttled proxy (hardware GL)

Follows [34](34-throttled-fps.md) and [37](37-throttled-p1.md). Both found the average above
60 fps but **p1 (the slowest 1% of frames) below 60 fps at 4x throttle**. This step profiled
the render loop again under the step's command and cut the per-frame entity work:

`npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1 --gpu hardware`

## Verdict, stated plainly

- **Hardware GL, 4x throttle, desktop priority: p1 at or above 60 fps in all 6 runs of the
  final code** (62.9-69.9 fps). Base (`main` at `99410a5`) in the same window: 51.8-61.7 fps.
  **After beat before in 4 of 4 interleaved pairs**, by 3-21%. Average fps rose in every pair,
  from 97.6-130.8 to 177.2-188.1.
- The margin over 60 is small: the worst run of the final code was 62.9 fps.
- **At the agent shell's own priority (BelowNormal) the result is noise.** Under 100% machine
  load, three runs gave p1 53.2, 83.3 and 100.0 fps, with averages of 248-383 fps. The
  throttle is not holding at that priority (37 found the same). The desktop-priority figures
  above are the measurement, not these.
- **Software GL with vsync on (how a browser runs the game): even.** p1 36.1 and 36.9 fps
  before, 35.8 and 40.3 fps after, 60 fps average both.
- **Software GL in the bench's uncapped mode: lower.** p1 15.6-33.6 fps before, 6.6-8.0 fps
  after (3 of 3 pairs lost); averages equal (about 82 fps). The cause is in the section "Software GL: the uncapped bench" below.
  This one is the step's bare command (no `--gpu`).
- **Not evidenced:** p1 on a real mid-range machine. That still needs a human with one.

## How it was measured

Two builds side by side: **before** is a `git archive` of `main` at `99410a5`, and **after** is
this branch. They ran in turns (before, after, then after, before), 10 s each, fresh browser
per run. During the runs `chrome-headless-shell` was raised to High priority every 250 ms
([37-bench-priority.ps1.txt](37-bench-priority.ps1.txt); its log showed the raises). Without that the
browser inherits the agent shell's BelowNormal priority. The machine sat at 52-100% CPU load
from other agents' builds and WSL.

Frame of the last hardware run, final code: [41-bench-500-throttle4-hw.png](41-bench-500-throttle4-hw.png).
Checked by eye: the HUD reads 495 people at 07:55 with rain; the crowd stands around the
campfire and the first house frame in full art; woodcutters, deer, rabbits, cattle, sheep,
chickens and the farm plot are drawn around it. 0 placeholders; the 378 stand-in frames are
the labelled stand-ins of [36](36-stand-ins-confirmed.md).

### Hardware GL, interleaved pairs, final code

| pair | before: p1 fps (99th-pct frame), avg fps | after: p1 fps (99th-pct frame), avg fps |
|---|---|---|
| 1 | 51.8 (19.3 ms), 97.6 | **62.9** (15.9 ms), 183.7 |
| 2 | 60.6 (16.5 ms), 130.5 | **66.2** (15.1 ms), 188.1 |
| 3 | 61.7 (16.2 ms), 130.8 | **68.0** (14.7 ms), 178.8 |
| 4 | 61.0 (16.4 ms), 128.9 | **65.4** (15.3 ms), 177.2 |

Two more runs of the final code on their own, after the pairs: **64.1** fps p1 (15.6 ms;
average 190.7) and **69.9** fps p1 (14.3 ms; average 193.8).

Raw lines, as printed:

```
before screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 97.6 fps, p1 51.8 fps (99th-percentile frame 19.3 ms; 976 frames, last second 95.0 fps, worst frame 29 ms, sim tick 471)
after screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 183.7 fps, p1 62.9 fps (99th-percentile frame 15.9 ms; 1838 frames, last second 197.3 fps, worst frame 42 ms, sim tick 486)
after screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 188.1 fps, p1 66.2 fps (99th-percentile frame 15.1 ms; 1881 frames, last second 210.2 fps, worst frame 38 ms, sim tick 476)
before screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 130.5 fps, p1 60.6 fps (99th-percentile frame 16.5 ms; 1306 frames, last second 139.3 fps, worst frame 27 ms, sim tick 475)
before screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 130.8 fps, p1 61.7 fps (99th-percentile frame 16.2 ms; 1310 frames, last second 124.0 fps, worst frame 28 ms, sim tick 471)
after screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 178.8 fps, p1 68.0 fps (99th-percentile frame 14.7 ms; 1790 frames, last second 192.2 fps, worst frame 36 ms, sim tick 474)
after screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 177.2 fps, p1 65.4 fps (99th-percentile frame 15.3 ms; 1775 frames, last second 166.9 fps, worst frame 38 ms, sim tick 476)
before screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 128.9 fps, p1 61.0 fps (99th-percentile frame 16.4 ms; 1289 frames, last second 132.7 fps, worst frame 25 ms, sim tick 472)
screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 190.7 fps, p1 64.1 fps (99th-percentile frame 15.6 ms; 1907 frames, last second 177.1 fps, worst frame 43 ms, sim tick 478)
screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 10.0 s: average 193.8 fps, p1 69.9 fps (99th-percentile frame 14.3 ms; 1943 frames, last second 197.2 fps, worst frame 30 ms, sim tick 475)
```

## What the profile showed

**The slow 1% are ordinary frames, stretched.** A Chrome trace of the throttled page (10 s,
hardware GL) found every one of the slowest intervals to be a single animation-frame task of
12-14 ms, against a median of 1.9 ms. There was no GC pause, no worker message and no
layout in them. The DevTools throttle suspends the main thread in slices, so a frame that
straddles a suspension takes several times its work. Per-phase timers in the renderer (scratch
instrumentation, not committed) agreed: in the slow frames, each phase cost about 4x its
mean, with no single phase standing out. **So p1 follows the work done in every frame.** Mean
per frame, 4x throttle, wall time, 2,562 frames. Measured with the floor render group (below,
not landed) in place and before the entity changes:

| phase | ms per frame |
|---|---|
| Pixi render (mostly rebuilding the instruction list) | 1.05 |
| entity commands in `computeVisibleFrame` | 0.78 |
| `FrameRenderSystem.onFrame` (sprite writes, glide) | 0.73 |
| effects system | 0.27 |
| sorting the entity commands | 0.25 |
| `EntityChunks.within` | 0.17 |
| all | 3.45 |

Most of the entity cost repeats every frame for nothing. The sim feed builds new entity objects
only with a new state, every 300 ms, and the renderer draws 40-250 frames between states. Yet
every frame resolved each entity's art (`entitySubject`, a key string, a manifest lookup, a new
`PIXI.Rectangle` and anchor array), its placeholder name, building footprint and depth. It
re-ran the chunk query with a fresh array and a numeric sort, and re-sorted about 1,000
entity commands.

## The changes

- `src/renderer/frame-entities.ts` (new; the entity half of `frame.ts`, as `frame-floor.ts` is
  the floor half). For each entity **object** it keeps an `EntityPrep`, made on first draw:
  sprite key, placeholder, depth, drawn elevation, disrepair tint, and the art itself when the
  art does not animate. Only an animated sprite (walk, idle, work cycles) calls `entityArt`
  each frame, for its current frame. The visible entities are kept sorted in draw order while
  the camera's tile range and the entity list hold. So under a still camera a frame neither
  re-resolves nor re-sorts them. It only places each one on screen and picks animation frames.
  The cache is keyed by object identity. **Entity objects must not be changed in place once
  drawn** (none are: `sim-feed.ts` builds new ones per state).
- `src/renderer/art.ts`: `entityArtAnimates(art, e, gameId)`, next to `spriteArt`, so the
  "does this sprite change with time" rule lives where the frame is picked.
- `src/renderer/culling.ts`: `EntityChunks.within` hands back the same (read-only) array while
  the range holds.
- `src/renderer/systems/frame-render.ts`: a sprite whose command is the same object as last
  frame (the still camera's floor, `frame-cache.ts`) is not re-placed; only its tint (the
  water ripple) is checked.

`frame.ts` re-exports `entityDepth` and `buildingStageTint`, so importers are unchanged.

## Tried and dropped

- **The floor in a Pixi render group of its own.** Pixi rebuilds a render group's whole
  instruction list whenever any child's zIndex changes, and gliding villagers change theirs
  every frame. That rebuilt the ~1,240 floor sprites every frame along with the ~1,040 entity
  sprites. In a separate group the floor kept its instructions: 2 rebuilds in 5 s instead of
  every frame (counted in the page). On hardware GL it was the bigger p1 gain (69.4-78.1 fps
  in 5 interleaved pairs). On software GL it lost badly: p1 4.2 and 4.2 fps against 6.1 and 7.5
  without the group, in interleaved pairs of the same build. The water's per-frame re-tint
  patched the floor group's vertex buffer in place, and SwiftShader blocks on that. With the
  ripple frozen (scratch), p1 rose to 13.9 fps (one unboosted run). Not landed. A test now pins that the frame's
  sprites stay direct children of the world container.
- **16 textures per batch instead of 4** (`batch-limit.ts`): no difference on hardware GL
  beyond run-to-run noise (p1 77.5 and 87.0 against 78.7 and 89.3). The cap stays at 4 for
  software GL ([31](31-software-gl-fps.md)).

## Software GL: the uncapped bench

The step's bare command runs software GL (SwiftShader), and the bench turns vsync off so the
frame rate can show headroom. Interleaved pairs, boosted, final code:

| pair | before: p1 fps, avg fps | after: p1 fps, avg fps |
|---|---|---|
| 1 | 33.6, 82.5 | 6.6, 81.9 |
| 2 | 15.6, 81.6 | 8.0, 81.6 |
| 3 | 29.6, 81.9 | 7.4, 82.2 |

The average is the same (SwiftShader is the limit), but the after build has more long stalls.
A trace put them inside the animation-frame task: single 110-360 ms frames. A CPU profile of
the same runs puts them in Pixi's buffer upload, in native `bufferSubData` (1.56 s of the
10 s). The renderer's own code did not get slower. It got faster, and that is the cause:

- adding a 1.5 ms busy-wait to each frame of the after build (scratch) **raised** its p1 from
  5.3-5.7 to 12.8-15.0 fps (2 pairs);
- `gl.finish()` at the start of each frame did not help (5.5 and 5.9 against 5.6 and 5.8).

With vsync off, a faster main thread hands SwiftShader frames faster than it rasterises them.
Then it blocks in an upload until SwiftShader catches up. **With vsync on, as a browser runs the
game, the two builds are even** (scratch harness `openHarness({ gpu: 'software', uncapped:
false })`, same bench and throttle, 2 pairs):

```
before vsync-on ... average 60.0 fps, p1 36.1 fps (99th-percentile frame 27.7 ms; ...)
after  vsync-on ... average 59.8 fps, p1 35.8 fps (99th-percentile frame 27.9 ms; ...)
after  vsync-on ... average 59.7 fps, p1 40.3 fps (99th-percentile frame 24.8 ms; ...)
before vsync-on ... average 59.9 fps, p1 36.9 fps (99th-percentile frame 27.1 ms; ...)
```

So the uncapped software-GL p1 measures SwiftShader backpressure more than the game. It is
queued for the bench (`wololo queue`): software-GL p1 should be measured with vsync on.

## It still draws the same world

- `npm run screenshot -- --day 40 --hour 22` and `--hour 10`, before and after: the night tint, smoke, lit
  windows, trees, buildings and animals match by eye. Pixel diff: 0.54% (night) and 1.21% (day) of
  pixels differ. Two shots of the same build differ by 1.52% (animation phase), so the
  difference is within run-to-run noise.
- `tests/renderer/culling.test.ts` "draws what a cold frame draws, villager animation and
  selection included, frame after frame": eight frames from one cache equal the same frames
  computed cold. They cover camera moves, a selection, a new entity list, a season change and
  art switched off. A villager's walk frame moves on across them. Freezing every sprite as still art (mutation tried)
  fails it.

## Tests

- `tests/renderer/culling.test.ts`: "resolves a still tree's art once per sim state, not every
  frame" (counts manifest lookups: none on later frames of a state, some for a new state;
  fails on the old per-frame resolve); the warm-equals-cold sequence above; "hands back the
  same list while the camera range holds, a new one when it moves".
- `tests/renderer/frame-render.test.ts`: "leaves a sprite alone when its command is last
  frame's object, but still takes its new tint" (fails on the old per-frame placement);
  "draws floor and entities as direct children of the world, in its one render group". The
  pool tests now look at every drawn sprite rather than the world's direct children.

```
npx vitest run tests/renderer
npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1 --gpu hardware
```

## Not done

- **Pixi still rebuilds the world's instruction list every frame** (29% of the throttled
  main thread in the base build's CPU profile): any gliding villager's new depth marks the whole group. The fix
  that worked on hardware GL (a floor render group) stalled software GL. A version that keeps
  the floor's buffer untouched between camera moves would need the water ripple drawn another
  way.
- **A real mid-range machine.** Still unmeasured.
