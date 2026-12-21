# 31 — Software GL at 500 villagers: 36 fps to 185 fps

BRIEF M8: *500 villagers 60 fps on mid-range hardware*. [23-performance.md](23-performance.md)
measured an RTX 4090 (327 fps) and SwiftShader software GL (36 fps), and said software GL was
bound by pixel fill that our code could not move. That was wrong. The bottleneck was Pixi's
**16-texture batch shader**, and capping a batch at **4 textures** moves software GL from
11.7-50.4 fps to 56.2-187.7 fps on the same bench, in the same interleaved runs.

## Result

`npm run screenshot -- --bench 500 --fps 20 [--gpu hardware]`. Each pair ran back to back,
before then after, with a fresh browser per run. "Before" is commit `5890600` (this branch's
base) in its own worktree, given the same `scripts/screenshot.mjs`, so both sides were measured
with the same flags. Raw output: `out/bench-ab-software.txt`, `out/bench-ab-hardware.txt`.

| run | before: avg fps (worst frame) | after: avg fps (worst frame) |
|---|---|---|
| software GL, round 1 | 50.4 (2,779 ms) | **187.7** (122 ms) |
| software GL, round 2 | 11.7 (10,391 ms) | **56.2** (3,922 ms) |
| software GL, round 3 | 19.8 (8,315 ms) | **185.0** (195 ms) |
| RTX 4090, round 1 | 234.2 (27 ms) | 277.9 (20 ms) |
| RTX 4090, round 2 | 342.0 (40 ms) | 289.5 (18 ms) |
| draw calls per frame | 3 | 43-71 |

Verdict: **software GL at or above 60 fps in 2 of 3 runs (185-188 fps); 56.2 fps in the third,
taken while the machine was at 100 % load.** The hardware GPU is unchanged within run-to-run
noise (234-342 before, 278-290 after). One more after-only run with the final code, after the
gate passed: `npm run screenshot -- --bench 500 --fps 15` gave **68.4 fps** average (worst frame
100 ms), with the machine still loaded.

### The machine was not quiet

This machine (24 logical cores) sat at **100 % CPU load** from other work for the whole
session (`Win32_Processor.LoadPercentage`). SwiftShader spreads rasterisation over every
core, so its rate swings with other people's work. One 4 s sample once took 56 s of wall
time. Because of this, single fps numbers mean little here: compare the before/after pairs,
which ran seconds apart. Round 2 is the contended pair: both sides dropped, and the
after side still ran about 5× faster.

## How the bottleneck was found

1. **Main thread: 93 % idle.** A CPU profile of the page during the bench (CDP `Profiler`)
   showed 551 ms of work in 10 s. The renderer's per-frame compute from devlog 23
   (`computeVisibleFrame`, sprite pooling) is not the limit.
2. **GPU process: 100 % busy.** A Chrome trace showed `CrGpuMain` spending all of its time in
   `SkiaOutputSurfaceImplOnGpu::BeginAccessImages`, waiting for SwiftShader to finish the
   WebGL frame.
3. **The frame's GL calls were tiny and did not change.** Wrapping the WebGL context showed
   per frame: 1 clear, 3 `drawElements`, about 25 `bindTexture`, no texture uploads. These
   counts were the same at 46 fps and at 3.6 fps, so the slow-down came from inside
   SwiftShader, not from more work.
4. **Fill split.** Floor: 1,241 sprites, 2.54 M pixels. Entities: 1,029 sprites, 3.32 M
   pixels. That is about 6.4× the 0.92 M-pixel screen. Hiding the world container brought
   48-60 fps back. Hiding the DOM panels did nothing.
5. **The shader.** Pixi binds up to `limits.maxBatchableTextures` textures (16 here) and picks
   one per pixel with an `if (vTextureId < i.5) … else …` chain over all of them
   (`generateTextureBatchBitGl`). The variable is flat per sprite, so a GPU branches cheaply.
   A CPU rasteriser pays for the chain on every pixel. I measured with a dev-only hook that
   set the limit before the first frame. Columns: fps (uncapped) / draw calls per frame /
   GPU-process CPU ms per frame (CDP `SystemInfo.getProcessInfo`), one fresh browser per run:

   | textures per batch | fps, uncapped | draws | GPU-process CPU ms per frame, uncapped |
   |---|---|---|---|
   | 16 (Pixi default) | 35.8, 60.0 | 3 | 324 |
   | 8 | 112.3, 129.4 | 12-13 | 132-149 |
   | 4 | 78.0, 192.0 | 43-71 | 93-99 |
   | 2 | not run uncapped (60 with vsync) | 227 | 167 (vsync on) |
   | 1 | not run uncapped (60 with vsync) | 641 | 201-217 (vsync on) |

   With vsync on, the CPU per frame reads higher (4 textures: 101-184 ms), probably
   because SwiftShader's worker threads spin while they wait. Compare rows within one column.

   4 is the fastest. Below 4 the extra draw calls cost more than the shorter chain saves.

   The before runs also show **multi-second stalls with short bursts at about 190 fps**
   (before, round 2: "last second 188.5 fps", worst frame 10.4 s). That pattern fits
   SwiftShader compiling large shader routines on the fly, and a 16-sampler shader is the
   largest. It is an inference: SwiftShader emits no trace events that would show it.

## The change

- `src/renderer/batch-limit.ts`: `MAX_BATCH_TEXTURES = 4` and `capBatchTextures(limits)`,
  which only ever lowers the limit.
- `Renderer.init` calls it right after `app.init`, before the ticker starts. Pixi builds its
  batcher and batch shader from the limit on first use.
- `scripts/screenshot.mjs`: an `--fps` run now turns off vsync and the frame cap on software
  GL too (`chromiumArgs`), so a software bench can report more than 60 fps. Plain
  screenshots keep vsync.

Tests: `tests/renderer/batch-limit.test.ts` covers three things. The cap lowers 16 to 4. It
never raises a lower GPU limit. `Renderer.init` applies the cap before the ticker's first
frame. With the call removed from `Renderer.init`, the last test fails.
`tests/screenshot-args.test.ts` checks the flag sets.

Look: day 100, seed 42, noon, paused, captured on both builds. 1,510 of 921,600 pixels
differ. Two captures of the same after build differ by 934 pixels in the same places: chimney
smoke and other animations near the town, which follow wall-clock time. The cap does not
change what is drawn.

## Not done, and why

**Cached terrain layer.** The floor is 43 % of the filled pixels (2.54 M of 5.86 M). Drawing
it into one screen-sized render texture would cut that to 0.92 M on frames where the camera
holds still. Software GL already runs well above 60 fps on uncontended runs, so the extra
moving parts (redraw on pan, zoom, selection, season, field and road changes) are not worth
adding yet. It is the next step if a weak device shows fill in a profile.

**Real mid-range hardware.** Neither machine here is mid-range. Software GL is a stricter test
than any mid-range GPU (it rasterises on the CPU), and it now holds 60 fps with room to
spare. A mid-range GPU in the hands of a person is still unmeasured.

## Commands

```
npm run screenshot -- --bench 500 --fps 20 --out out/bench-sw.png                 # software GL, uncapped
npm run screenshot -- --bench 500 --fps 20 --gpu hardware --out out/bench-hw.png  # GPU, uncapped
npx vitest run tests/renderer/batch-limit.test.ts tests/screenshot-args.test.ts
```
