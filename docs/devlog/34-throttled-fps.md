# 34: 500 villagers on a 4x CPU-throttled proxy for mid-range hardware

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
capture: five starved in the first day of the bench world; 0 placeholders).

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
