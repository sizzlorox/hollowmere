# 34: 500 villagers on a 4x CPU-throttled proxy for mid-range hardware

## Re-measured 2026-12-16 on the current build (average and p1)

**No real mid-range GPU or mid-range machine was measured.** This machine exposes only an
RTX 4090. The figures below come from the same proxy as the original section further down:
DevTools 4x CPU throttling of the page's main thread, drawn either on the RTX 4090
(`--gpu hardware`) or on SwiftShader software GL (the default). Neither is a mid-range GPU.

This build has the full art and effects set (rain, smoke, lighting, crops, the villager
variants) that the first measurement predates. The bench line now also prints **p1 fps**: 1000
divided by the 99th-percentile frame interval (nearest rank), the rate the slowest 1% of
frames fall below (`src/renderer/systems/fps.ts`, `benchLine` in `scripts/screenshot.mjs`).

### Daytime window: all 495 villagers awake and drawn

The bare bench starts at midnight, when every villager sleeps indoors and none is drawn
(counted from `window.Hollowmere.villagers()`: 0 drawn at 02:55, 495 drawn and on screen from
06:00). A window from the start therefore includes some hours with no villagers on screen. The
fair figure starts at 07:00 at 1x speed (`--hour` alone opens the page paused):
`npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1 --fps 10 [--gpu hardware]`.
Raw lines: `out/bench-day-t4.txt`. Frame: [34-bench-500-throttle4-day.png](34-bench-500-throttle4-day.png)
(the crowd at the camp at 18:54 when the shot was taken, 0 placeholders). Checked by eye: the
HUD reads 495 people, the villagers stand around the campfire and the first house in full art
with rain, smoke and dusk lighting, and woodcutters, deer, cattle and the farm plot are drawn
around them. No debug text, blank tiles or stand-in sprites.

| 10 s, 07:00 onward, 1x | average fps | p1 fps (99th-percentile frame) | worst frame |
|---|---|---|---|
| hardware GL, 4x throttle, run 1 | **172.2** | **37.0** (27.0 ms) | 44 ms |
| hardware GL, 4x throttle, run 2 | **174.5** | **42.9** (23.3 ms) | 41 ms |
| software GL, 4x throttle, run 1 | **149.2** | **23.1** (43.3 ms) | 125 ms |
| software GL, 4x throttle, run 2 | **144.2** | **12.3** (81.2 ms) | 214 ms |
| hardware GL, no throttle | 247.9 | 128.2 (7.8 ms) | 21 ms |

The bare command as the step asked for, final code (`out/bench-final-t4.txt`):

```
npm run screenshot -- --bench 500 --throttle 4
screenshot: bench 500 villagers, software GL, CPU throttle 4x, 10.0 s: average 151.7 fps, p1 13.2 fps (99th-percentile frame 75.6 ms; 1520 frames, last second 143.3 fps, worst frame 207 ms, sim tick 903)
npm run screenshot -- --bench 500 --throttle 4 --fps 20 --gpu hardware --out out/bench-final-hw.png
screenshot: bench 500 villagers, hardware GL, CPU throttle 4x, 20.0 s: average 146.5 fps, p1 29.6 fps (99th-percentile frame 33.8 ms; 2934 frames, last second 171.1 fps, worst frame 60 ms, sim tick 1331)
```

Verdict, stated plainly:

- **Average: above 60 fps in every 4x-throttled run** (144.2-174.5 fps in the daytime window,
  146.5-164.5 fps from the start).
- **p1: below 60 fps in every 4x-throttled run.** 29.6-42.9 fps on hardware GL, 9.0-23.1 fps
  on software GL. On the proxy, at least 1% of frames take longer than 16.7 ms.
- M8 "60 fps on mid-range hardware" therefore holds for the average on the proxy, not for
  the slowest 1% of frames. It is still not evidenced on a real mid-range machine.

### Where the slow 1% comes from

p1 at different throttle rates, hardware GL, 20 s from the start (`out/bench-p1-t4.txt`):
**129.9 fps at 1x, 74.1 at 2x, 29.7 and 31.3 at 4x**. Software GL: 7.2 fps at 1x, 12.5 at 2x,
9.0-9.5 at 4x.

- **Software GL:** p1 is 7 fps with no throttle at all, so those 75-140 ms frames are
  SwiftShader rasterising in Chrome's GPU process, which the throttle does not touch (as in
  [31](31-software-gl-fps.md)). No main-thread change can move them.
- **Hardware GL:** p1 falls in step with the throttle. Unthrottled, the 99th-percentile frame is
  7.7 ms against an average frame of 3.6 ms (278.4 fps). Throttled 4x, the main thread has no idle time
  left (CPU profile, 10 s: 60 ms idle). A CPU profile split into frames found no single cause
  of the slow frames: every function in them (`renderFrame`, `FrameRenderSystem.onFrame`,
  `computeVisibleFrame`, Pixi's `render`) costs about 4x what it costs in a median frame.
  That fits the throttle's own thread suspension, and other agents' builds sharing the
  machine, more than any one renderer cost. Shares of the whole 10 s profile (final code,
  `out/prof-after.cpuprofile`): `renderFrame` 61% (6,219 of 10,227 ms), and inside it
  `computeVisibleFrame` 22% and functions named `render` (mostly Pixi's) 27%; garbage
  collector 5%.
- **Worker messages:** 17 of the 29 slowest frames (59%) had a worker message arrive in them,
  against 19% of all frames. One cause was found and fixed. Each 1 s observer refresh
  returns nine replies, and six of them re-rendered the inspector, chronicle and statistics
  DOM, so the panels were rebuilt six times a second (seven with the refresh's own render).

### The change: one panel render per frame, not per reply

`src/renderer/coalesce.ts` (new) gathers the refresh and every reply that arrives before the
next animation frame into one panel render (`bootstrap.ts`, `renderPanels`). CPU profile,
10 s, 4x, hardware GL, interleaved (`out/prof-ab-panels.txt`):

| round | before: chronicle + statistics render, `onMessage` | after |
|---|---|---|
| 1 | 87 ms, 148 ms | 49 ms, 84 ms |
| 2 | 142 ms, 191 ms | 64 ms, 55 ms |

That roughly halves the panel and message cost. It is 1-2% of the main thread, though, and
an interleaved fps A/B (3 rounds, 20 s each, `out/bench-ab-p1-hw-t4.txt`) could not separate
it from the machine's noise: before 27.9-49.3 fps p1, after 30.7-47.4 fps p1. **It did not
measurably raise p1.** The panels still update live: `node scripts/check-panels.mjs --seasons summer`
passes (every panel has content, console clean), and at 30x the selected villager's
inspector needs changed at each of four readings 3 s apart.

Not done: the per-frame work itself (sprite placement, culling, Pixi's batcher) is spread
evenly and has no outlier to cut. A cheaper `computeVisibleFrame` or a cached terrain layer
would lower every frame, the slow ones included. That is the next step if p1 at 4x matters
more than the average. Re-measuring on a real mid-range or integrated GPU needs a human with
that machine.

Tests: `tests/renderer/fps.test.ts` (p1 from the 99th-percentile interval, a stall in under
1% of frames does not move it, the window is bounded and reset clears it),
`tests/renderer/coalesce.test.ts` (six requests make one run, none are lost while it runs, a
throw does not wedge it), `tests/screenshot-args.test.ts` (the bench line reports average and
p1).

## The original proxy step (before the art set)

BRIEF M8: *500 villagers 60 fps on mid-range hardware*. [24](24-final.md) and
[29](29-acceptance-final.md) left this as **not evidenced on mid-range**: the RTX 4090 gave
321 fps, and software GL gave 36 fps in [23](23-performance.md) and 56-188 fps in
[31](31-software-gl-fps.md). No mid-range machine is available here, so this step adds a
repeatable proxy for one and measures it.

## The proxy: `--throttle 4`

`npm run screenshot -- --bench 500 --throttle 4 [--gpu hardware]` runs the bench with Chrome
DevTools CPU throttling (`Emulation.setCPUThrottlingRate`, rate 4) on the page's main thread.
That is the thread that runs the renderer: culling, sorting, sprite updates, Pixi's batcher
and the DOM panels. A 4x slower i7-13700K core is well below a current mid-range laptop CPU.

What the proxy does not slow, stated plainly:

- **The sim worker.** DevTools throttling applies to the page's main thread, not to its
  dedicated worker. The worker posts a state every 300 ms either way; the bench measures the
  frames drawn between posts.
- **The GPU.** `--gpu hardware` still draws on the RTX 4090. The "integrated GPU path" in the
  plan could not be taken: this machine has one display adapter (`Win32_VideoController`:
  NVIDIA GeForce RTX 4090 only; the CPU's UHD 770 is not exposed). Software GL
  (SwiftShader, the default backend) stands in for a weak GPU instead: it rasterises on the
  CPU, in Chrome's GPU process, which the throttle does not slow.

The proxy is therefore *a slow CPU with a fast GPU* (`--gpu hardware`) and *a slow CPU with a
CPU-rasterised GPU* (software GL). A real mid-range machine is still unmeasured.

A bare `npm run screenshot -- --bench 500` now measures fps too (10 s by default) and saves
`out/bench-500.png`. Before, it failed for want of `--out` and measured nothing without `--fps`.

## Result

Interleaved before/after runs, 20 s each, fresh browser per run, `--throttle 4`. "Before" is
the renderer at `a1b00be` (this branch's base), measured with the same new script. Raw lines:
`out/bench-ab-hardware-t4.txt`, `out/bench-ab-software-t4.txt`.

| run, 4x CPU throttle | before: avg fps (worst frame) | after: avg fps (worst frame) |
|---|---|---|
| hardware GL, round 1 | 71.8 (68 ms) | **102.0** (43 ms) |
| hardware GL, round 2 | 84.2 (54 ms) | **100.5** (46 ms) |
| hardware GL, round 3 | 89.9 (49 ms) | **102.5** (43 ms) |
| software GL, round 1 | 93.6 (312 ms) | **96.9** (469 ms) |
| software GL, round 2 | 110.3 (112 ms) | **140.6** (139 ms) |

Final code, bare command, after the last edit:

```
npm run screenshot -- --bench 500                 # software GL, unthrottled
screenshot: bench 500 villagers, software GL, CPU throttle 1x, 10.0 s: average 152.1 fps (1516 frames, last second 176.4 fps, worst frame 188 ms, sim tick 1064)
npm run screenshot -- --bench 500 --throttle 4    # software GL, 4x
screenshot: bench 500 villagers, software GL, CPU throttle 4x, 10.0 s: average 151.2 fps (1515 frames, last second 146.6 fps, worst frame 180 ms, sim tick 987)
```

Frame: [34-bench-500-throttle4.png](34-bench-500-throttle4.png) (495 villagers alive at the
capture: five starved in the first day of the bench world; 0 placeholders). This frame is from
the build before the art set and the HUD rework: its top line is that build's one-line debug
HUD, cut off with "…", and the overlay, chronicle and statistics panels were open. It is kept
as the record of that run, not as how the game looks now; the daytime frame above is.

Verdict: **at or above 60 fps in every 4x-throttled run, before and after: 96.9 to 140.6 fps
after this change, against a 60 fps target.** The worst single frames (43-469 ms) are stalls,
not the rate. On software GL they come from SwiftShader (as in 31); on hardware GL, 43-46 ms
remains, one dropped-frame hitch at most every few seconds.

Software GL beats hardware GL under the throttle because SwiftShader works in the GPU process,
which the throttle leaves alone, while the D3D11 path does more work on the throttled thread.

Unthrottled hardware GL for scale: 298.0 fps (15 s, worst frame 25 ms; `out/bench-t4-hw.txt`).
The same file's first 4x run on the old code shows why the averages alone are not enough:
71.6 fps average, but a last second at 7.4 fps and a 347 ms worst frame.

## What the profile showed, and the change

CPU profile of the 4x-throttled page (CDP `Profiler`, 10 s, hardware GL, old code): 839 frames,
frame time p50 10.4 ms, p90 20.1 ms, p99 42.2 ms. Self time: `computeVisibleFrame` 1,665 ms,
garbage collector 1,206 ms, `FrameRenderSystem.onFrame` 567 ms, the HUD overlay (fps line
and DOM text) about 270 ms plus layout inside `(program)`.

1. **HUD refresh at 4 Hz, not every frame** (`Renderer.ts`, `HUD_REFRESH_MS = 250`). Every frame
   ran each system's `onOverlay` and wrote the HUD's `textContent`, which relayouts the page.
   The world still draws every frame; the HUD text updates four times a second, which still
   shows every game hour at 1x (one day in 24 s).
2. **No per-frame Set of all command keys** (`frame.ts`). `spriteCount` built a 2,300-entry
   array and Set every frame, and nothing read it. Removed. Keys are unique per frame
   (one pooled sprite each), now checked by a test.
3. **No per-frame Set of active sprites** (`systems/frame-render.ts`). A sprite entry carries
   the number of the last frame that drew it; sprites not stamped this frame go back to the
   pool.

The same profile after 1 and 2: 1,676 frames in 10 s, p50 4.8 ms, p90 10.1 ms, p99 18.7 ms,
garbage collector 675 ms.

Tests:

- `tests/renderer/registry.test.ts` "rebuilds the HUD text at most every 250 ms": two frames
  125 ms apart write the HUD once, and the swapped world appears only after 250 ms. It fails
  on the old per-frame write (2 overlay builds instead of 1).
- `tests/renderer/frame-render.test.ts`: a sprite is kept across frames for the same key,
  sprites that leave view go back to the pool, and pooled sprites are reused. It fails when the
  stamp check is off by one frame (mutation tried).
- `tests/renderer/frame.test.ts` "gives every command of a frame its own key".
- `tests/screenshot-args.test.ts`: `--throttle` parsing (rate at least 1, needs a bench run,
  never sent to the page), and bare `--bench N` defaulting to a 10 s measurement.

## Not done, and why

- **Throttling the sim worker too.** Playwright's CDP session attaches to the page, not its
  worker. The worker's cost is the headless year (M8 criterion 2, 4.6 s per game-year), not
  the frame rate.
- **Cached terrain layer, as in 31.** Every 4x run already holds 60 fps.
- **A real mid-range machine.** Still unmeasured. The proxy shows that the renderer's main-thread
  work fits in 60 fps on a CPU four times slower than this one. It does not show that a given
  integrated GPU keeps up with the fill. [31](31-software-gl-fps.md) measured fill on
  software GL.

## Commands

```
npm run screenshot -- --bench 500                                   # 10 s, software GL
npm run screenshot -- --bench 500 --throttle 4                      # mid-range proxy, software GL
npm run screenshot -- --bench 500 --fps 20 --throttle 4 --gpu hardware
npx vitest run tests/screenshot-args.test.ts tests/renderer/registry.test.ts tests/renderer/frame-render.test.ts tests/renderer/frame.test.ts
```

The machine was shared with other agents' builds during every run. Compare the before/after
pairs, which ran seconds apart.
