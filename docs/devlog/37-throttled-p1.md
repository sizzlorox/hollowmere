# 37: p1 frame time for 500 villagers on the 4x-throttled proxy

Follows [34](34-throttled-fps.md), which found the average above 60 fps but **p1 below 60 fps
in every 4x-throttled run** (29.6-42.9 fps on hardware GL, 9.0-23.1 on software GL). This
step profiled the renderer under `npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1`
and cut its per-frame work and garbage. The verdict first, then the evidence.

## Verdict, stated plainly

- **Renderer cost per frame: down by about 40%, and GC time by about 60%.** This is measured
  in one process with both builds interleaved, so machine load affects both builds alike
  (below).
- **Average fps on the proxy: not regressed. Higher in 7 of 8 interleaved hardware-GL pairs**
  (median pair ratio 1.35).
- **p1 on the proxy: not measurably improved.** After was higher in 4 of 8 hardware-GL pairs.
  Median p1 was 47.5 fps after and 50.8 fps before. Every after-run but one is at or above
  34's lowest figure (29.6 fps). But the unchanged base build scored 21.8-92.6 fps in the same
  session, so this step cannot claim the gain over 34's numbers. On software GL, p1 stays
  bound by SwiftShader, as 34 found.
- **Why p1 did not move:** the machine's CPU read 100% load for the whole session
  (`Win32_Processor.LoadPercentage`; other agents' builds, a balance run with 4 jobs, WSL). The
  slowest 1% of frames are single 20-35 ms gaps in the page's main thread. Each lands in
  whatever function was running (sorting, Pixi's batcher, `applyCommand`, GC). That is the
  thread being descheduled, not renderer work that code can remove. The same profile shows the
  sim-state frames are not the tail: 5 of the slowest 18 frames had a state arriving.
- **Not evidenced:** p1 on an idle machine, and on a real mid-range one. Both still need a
  human (see "Not done").

## What the profile showed

A CPU profile of the 4x-throttled page (CDP `Profiler`, 10 s, hardware GL, sampling every
0.2 ms) was cut into frames at each `renderFrame`. Base build (`e99cd27`): 895 frames,
**`renderFrame` 6.0 s of 10 s (6.7 ms a frame)**. The largest shares were
`computeVisibleFrame` (2.07 s inclusive), `FrameRenderSystem.onFrame` (2.27 s), garbage
collector 641 ms (6.3%), and Pixi's batcher. The slowest frames held a 142 ms GC pause, a
93 ms stall inside `Glide.at` and 49 ms inside `onFrame`.

Per-frame work that did not need to happen every frame:

1. **~2,500 sprite-key strings a frame.** Every floor tile, cliff and entity built
   `` `${layer}:${tx}:${ty}` `` anew. Each new string was garbage, and each was hashed again
   by the sprite map, the glide map and the glide Set.
2. **The whole floor, every frame.** The chunk cache (31) kept each chunk's autotile pick, but
   each frame still walked every tile of the covering 16x16 chunks, made a command for each
   one that can reach the screen, and sorted them together with the entities. The bench camera
   does not move.
3. **`tint` written to every sprite every frame.** Pixi's `tint` setter parses a colour on
   each write, even when the value is the same.
4. **A new `Set` of gliding keys every frame**, and a string key per animated sprite per frame
   for the sub-frame texture cache.
5. **The entity chunk index rebuilt with a Map of growing arrays** for 20,000+ entities on
   every sim state (3 times a second). That cost landed in the frames that took a state.
6. **Town framing walked all 20,000+ entities every frame** (`town-frame.ts`), twice. That was
   to learn that nothing had changed.

## The changes

- `frame-cache.ts`, `frame-floor.ts`: floor tiles and cliff sides carry their key and depth,
  made once when the chunk is built. `FrameCache.entityKey(kind, id)` keeps one key string
  per entity across frames.
- `frame.ts`, `frame-floor.ts`, `frame-cache.ts`: **the floor commands of a still frame are
  reused.** `floorCommands` builds them, already sorted, for a view (camera, zoom, screen,
  selected tile). The cache returns the same objects while neither the view nor the floor
  chunks change; `ChunkCache.generation` moves when the chunks are dropped. Only the water's
  ripple tint is recomputed each frame. Entities are sorted on their own and merged with the
  floor (`mergeSorted`). The order is the same as the old single sort, ties included.
- `systems/frame-render.ts`: each sprite entry remembers the texture, tint and alpha last
  written, and skips unchanged writes. Uses one reused gliding Set. Sub-frame textures are
  cached by art texture and a packed numeric rectangle instead of a string.
- `culling.ts`: `EntityChunks` is a counting sort into two `Int32Array`s, with no Map or
  per-chunk arrays.
- `town-frame.ts`: `TownFraming` remembers the last entity list it found settled in the
  current view. It does not walk the list again until the list or the camera changes.

Systems that receive the commands only read floor commands (lighting, effects, overlays,
selection, inspect). `fadeOccluders` changes alpha on entity commands only. Reusing floor
commands across frames is therefore safe. That is noted on the board for other steps.

## Evidence

### Frame cost in one process, before and after interleaved

`computeVisibleFrame`, then `FrameRenderSystem.onFrame`, then `sortChildren`: the renderer's
own per-frame work, without the GL draw. Scene: seed 42 world, 13,000 trees, 400 animals,
500 villagers that step a tile and arrive as a new entity list every 68 frames (300 ms at
about 225 fps), real manifest art, 1280x720. Both builds ran in one vitest process (the base
from a `git archive` of `e99cd27`), in alternating blocks of 40 frames, 2,128 timed frames
each. GC was counted with a `PerformanceObserver` on `gc` (raw: `out/frame-ab.txt`).

| per frame | before (e99cd27) | after |
|---|---|---|
| mean | 7.12 ms | **4.57 ms** (-36%) |
| median | 5.59 ms | **3.08 ms** (-45%) |
| a frame that takes a new sim state (mean of 32) | 10.0 ms | **5.0 ms** |
| GC pauses / total / longest | 77 / 268.6 ms / 19.3 ms | **61 / 101.2 ms / 9.2 ms** |
| p99 | 33.7 ms | 33.3 ms |

A first run without the state split gave mean 8.32 to 5.25 ms and median 6.10 to 3.55 ms. The
p99 does not move: like the browser's, it is the process being descheduled on the loaded
machine (the max frame was 103 ms before and 134 ms after, on code that does a fixed amount
of work).

The live profile agrees (hardware GL, 4x, 10 s, every change but the town-framing one;
`out/prof-a3.cpuprofile`): 1,865 frames, `renderFrame` 5.4 s (**2.9 ms a frame, against
6.7 ms**), garbage collector 3.0% of the profile (was 6.3%).

### The bench, before and after interleaved

Hardware GL, 4x throttle, 20 s windows (`--fps 20`), daytime start. Each pair ran
back-to-back with a fresh browser, and the order alternated each round. Raw lines:
`out/ab-hw-final.txt`, `out/ab-hw-final2.txt`.

| pair | before: avg fps, p1 fps | after: avg fps, p1 fps |
|---|---|---|
| 1 | 266.4, 59.5 | 243.0, 40.0 |
| 2 | 96.5, 21.8 | **150.9, 37.2** |
| 3 | 171.1, 36.6 | **268.6, 70.9** |
| 4 | 120.2, 24.0 | **325.5, 96.2** |
| 5 | 229.1, 51.0 | 259.1, 28.4 |
| 6 | 253.2, 55.2 | 254.7, 54.9 |
| 7 | 205.9, 50.5 | **338.9, 112.4** |
| 8 | 297.0, 92.6 | 307.2, 37.3 |
| median | 217.5, 50.8 | 263.9, 47.5 |

The base build ran 96.5-297.0 fps on its own across these runs, so the load moved by 3x
within minutes. Pairs taken seconds apart are the only fair comparison. They show the
average up (7 of 8) and p1 even (4 of 8).

Software GL, 4x, 10 s, the step's command (`out/ab-sw-final.txt`): before 45.0 / 10.7,
90.5 / 3.1, 134.7 / 10.1 (avg / p1); after 118.4 / 4.7, 94.2 / 15.6, 115.5 / 18.3.
Final code, the step's command exactly, run alone at the end (`out/bench-final-sw.txt`):

```
npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1
screenshot: bench 500 villagers, software GL, CPU throttle 4x, 9.9 s: average 145.7 fps, p1 5.1 fps (99th-percentile frame 195.7 ms; 1441 frames, last second 200.4 fps, worst frame 274 ms, sim tick 1333)
```

Software GL p1 swings from 3 to 18 fps on both builds. That fits 34's finding that
SwiftShader's rasterising in the GPU process sets it.

A tighter A/B was also tried and dropped. Both builds stayed open in one browser, with the
idle page frozen through `Page.setWebLifecycleState`. On software GL both pages fell to about
25 fps, so the frozen page still cost something. On hardware GL the browser crashed under
the load. It gave no usable numbers.

### It still draws the same world

Frames from the final code, paused at 09:00 on the bench day:
[37-bench-500-after-h9.png](37-bench-500-after-h9.png) (the framed camp) and
[37-bench-500-after-h9-zoom3.png](37-bench-500-after-h9-zoom3.png) (`--zoom 3`, so the
camera moved and the floor was rebuilt). Checked by eye: the HUD reads 495 people, the ground
is complete at both zooms with no gaps or stale tiles, and villagers stand in front of and
behind the house and the campfire in the right order. The capture line reports 0
placeholders. Pixel comparison of the world area against the base build at the same moment:
5.1% of pixels differ at zoom 1 and 12.6% at zoom 3. Two base-build runs differ from each
other by 13.7% at zoom 3 (rain, smoke and animation phase), so the difference is within
run-to-run noise.

## Tests

- `tests/renderer/frame-render.test.ts`: a steady frame writes no tint or texture to a sprite
  whose command did not change, and a changed tint or texture is still applied. It failed
  before the change (4 tint writes against 2). A pooled sprite reused for another key gets
  that key's tint, alpha and texture.
- `tests/renderer/culling.test.ts`: under a still camera the floor commands are the same
  objects frame to frame, and the whole frame equals a fresh one, water ripple included. This
  failed before the change, and fails if the water re-tint is removed (mutation tried). A
  moved camera, zoom, screen size, selected tile or season rebuilds the floor, and the result
  equals a fresh frame. `EntityChunks` matches a linear scan on an empty list and on entities
  at negative tiles.
- `tests/renderer/frame.test.ts`: `mergeSorted` orders two sorted lists as a stable sort of
  the first followed by the second, with many ties. It fails if ties go to the second list
  (mutation tried).
- `tests/renderer/town-frame.test.ts`: the same list in the same view is not walked again,
  and a new list with a villager gone off view still re-frames. It failed before the change
  (15 walks against 5).

## Not done, and why

- **p1 at or above 60 fps on the proxy.** It is not shown here: on this loaded machine the
  slowest 1% of frames are scheduler gaps for both builds. Re-run the pairs above on an idle
  machine: `npm run screenshot -- --bench 500 --throttle 4 --hour 7 --speed 1 --gpu hardware --fps 20`,
  alternating with a checkout of `e99cd27`.
- **Pixi's own per-frame cost** (`collectRenderables`, `packQuadAttributes`, batch breaks:
  about a quarter of the main thread). It scales with sprite count. A cached floor layer
  (render texture per view) would cut about 1,000 sprites from it. It needs the water's
  ripple moved out of the floor sprites first.
- **A real mid-range machine.** Still unmeasured, as in 34.
