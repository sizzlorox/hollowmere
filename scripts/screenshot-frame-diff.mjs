/**
 * screenshot-frame-diff.mjs: the pixel acceptance of a watched sequence
 * (`npm run screenshot -- --speed 3 --watch 30`, the frames wololo keeps as
 * app-t5s..t30s). screenshot.mjs judges a watch on the sim's data (the tick
 * advanced, villagers changed tile); this judges what a person sees in the
 * frames themselves, so a renderer that stops drawing villagers where they
 * are, or a frame that never changes, fails even when the data moves.
 *
 * Each frame is { width, height, rgba, villagers, progress }: the canvas
 * pixels, window.Hollowmere.villagers() (with each villager's `screen` foot
 * pixel, `zoom` and whether it is `drawn`) and window.Hollowmere.progress().
 *
 * - Villager pixels are the boxes a villager figure can cover around the feet
 *   of the villagers drawn in any frame. A pixel is identical when it never
 *   changed between two successive frames, after the frame-wide light change
 *   (day, dusk, night tint) is factored out. More than
 *   MAX_IDENTICAL_VILLAGER_SHARE of them identical: the villagers look frozen.
 * - The work-progress/carry indicator (who carries which good, the stockpile's
 *   goods, every building's stage) must change between some two frames.
 *
 * `npm run screenshot -- ... --watch S` runs this on every watch. To rerun it
 * on frames already saved (out-t<N>s.png + out-t<N>s.json):
 *   node scripts/screenshot-frame-diff.mjs out/check-watch/watch.png
 * Exits 1 when the sequence fails.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { decodePng } from './png-pixels.js';

/** The figure in the villager sprites (48 x 48 frames, foot anchor (24, 43),
 *  assets/characters/villager/*.png), in sprite pixels from the foot: the
 *  opaque body of the idle, walk and carry frames. A chop or farm swing
 *  reaches further, but the box is the villager, not its tool. */
const FIGURE = { left: 13, right: 13, up: 42, down: 2 };
/** Screen pixels of slack around the figure: the data is read beside the
 *  screenshot, and a walker is drawn between two tiles. */
const SLACK = 2;
/** A channel within this of the light-corrected previous value is unchanged
 *  (rounding of two tints, up to ~2x apart, on 8-bit channels). */
const PIXEL_TOLERANCE = 4;
/** Background pixels darker than this give no usable light ratio. */
const MIN_GAIN_SAMPLE = 16;
/** Most of the villager pixels that may stay identical across a watch. Half
 *  a box is ground and some villagers stand behind a building, so even a
 *  live town keeps much of it: seed 42 day 495 from 09:00 at 3x over 30 s
 *  keeps 69-70% (three runs); the same watch with the drawn villagers frozen
 *  keeps 89%, the light-change noise of day/night pairs being the rest. */
export const MAX_IDENTICAL_VILLAGER_SHARE = 0.8;

/**
 * The canvas pixel boxes ([x0, x1) x [y0, y1)) a sprite can cover for each
 * drawn villager with a screen position, clipped to the frame.
 */
export function villagerBoxes(villagers, width, height) {
  const boxes = [];
  for (const v of villagers) {
    if (!v.drawn || !v.screen) continue;
    const z = v.zoom ?? 1;
    const x0 = Math.max(0, Math.floor(v.screen.x - FIGURE.left * z - SLACK));
    const x1 = Math.min(width, Math.ceil(v.screen.x + FIGURE.right * z + SLACK));
    const y0 = Math.max(0, Math.floor(v.screen.y - FIGURE.up * z - SLACK));
    const y1 = Math.min(height, Math.ceil(v.screen.y + FIGURE.down * z + SLACK));
    if (x0 < x1 && y0 < y1) boxes.push({ x0, x1, y0, y1 });
  }
  return boxes;
}

function maskOf(boxes, width, height) {
  const mask = new Uint8Array(width * height);
  for (const b of boxes) {
    for (let y = b.y0; y < b.y1; y++) mask.fill(1, y * width + b.x0, y * width + b.x1);
  }
  return mask;
}

/** Per-channel light change from frame a to b: the median ratio b/a over the
 *  pixels outside the mask (the lighting tints the whole world container). */
function lightGain(a, b, mask) {
  const BINS = 1024;
  const MAX_RATIO = 4;
  const gains = [];
  for (let c = 0; c < 3; c++) {
    const hist = new Uint32Array(BINS);
    let n = 0;
    for (let p = 0; p < mask.length; p++) {
      if (mask[p]) continue;
      const av = a[p * 4 + c];
      if (av < MIN_GAIN_SAMPLE) continue;
      const r = Math.min(MAX_RATIO, b[p * 4 + c] / av);
      hist[Math.min(BINS - 1, Math.floor((r / MAX_RATIO) * BINS))]++;
      n++;
    }
    if (n === 0) {
      gains.push(1);
      continue;
    }
    let seen = 0;
    let bin = 0;
    while (seen + hist[bin] < n / 2) seen += hist[bin++];
    gains.push(((bin + 0.5) / BINS) * MAX_RATIO);
  }
  return gains;
}

/**
 * The villager pixels of a sequence (the boxes of every villager drawn in any
 * frame) and how many of them stayed identical across the whole sequence:
 * unchanged, once the light change is factored out, between every two
 * successive frames. A live villager that works in one place still leaves it
 * at some point in a watch of several game days (to sleep, eat, haul), so its
 * pixels change; a frozen one's never do.
 * @returns {{ identical: number, total: number }}
 */
export function identicalVillagerShare(frames) {
  if (frames.length < 2) return { identical: 0, total: 0 };
  const { width, height } = frames[0];
  const bad = frames.find((f) => f.width !== width || f.height !== height);
  if (bad) throw new Error(`frames differ in size: ${bad.width}x${bad.height} and ${width}x${height}`);
  const mask = maskOf(
    frames.flatMap((f) => villagerBoxes(f.villagers, width, height)),
    width,
    height,
  );
  const changed = new Uint8Array(mask.length);
  for (let i = 1; i < frames.length; i++) {
    const a = frames[i - 1].rgba;
    const b = frames[i].rgba;
    const gain = lightGain(a, b, mask);
    for (let p = 0; p < mask.length; p++) {
      if (!mask[p] || changed[p]) continue;
      for (let c = 0; c < 3; c++) {
        if (Math.abs(b[p * 4 + c] - gain[c] * a[p * 4 + c]) > PIXEL_TOLERANCE) {
          changed[p] = 1;
          break;
        }
      }
    }
  }
  let total = 0;
  let identical = 0;
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    total++;
    if (!changed[p]) identical++;
  }
  return { identical, total };
}

/** The work-progress/carry indicator of a frame: who carries what, the
 *  stockpile's goods and every building's stage (not where anyone stands). */
export function indicatorKey(frame) {
  const carriers = frame.villagers
    .filter((v) => v.carry)
    .map((v) => `${v.id}:${v.carry}`)
    .sort();
  const stages = Object.entries(frame.progress?.stages ?? {}).sort(([a], [b]) => Number(a) - Number(b));
  return JSON.stringify({ carriers, stockpile: frame.progress?.stockpileGoods ?? 0, stages });
}

/** The canvas's pixels cut out of a decoded page screenshot, given the
 *  canvas's page box: villager `screen` positions are canvas pixels. */
export function canvasPixels(page, box) {
  if (!box) throw new Error('the game canvas has no bounding box');
  const x0 = Math.max(0, Math.round(box.x));
  const y0 = Math.max(0, Math.round(box.y));
  const width = Math.min(page.width - x0, Math.round(box.width));
  const height = Math.min(page.height - y0, Math.round(box.height));
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const from = ((y0 + y) * page.width + x0) * 4;
    rgba.set(page.rgba.subarray(from, from + width * 4), y * width * 4);
  }
  return { width, height, rgba };
}

/** `out-t5s.png` -> `out-t5s.json`: the data a watched frame was taken with. */
export function watchDataPath(framePath) {
  return framePath.replace(/\.png$/i, '.json');
}

/** A diff frame from a page screenshot PNG and the data read with it
 *  ({ canvas: page box, villagers, progress }). */
export function diffFrame(png, record) {
  return { ...canvasPixels(decodePng(png), record.canvas), villagers: record.villagers, progress: record.progress };
}

/** One line: the identical share and how many distinct indicators. */
export function frameDiffSummary(frames) {
  const { identical, total } = identicalVillagerShare(frames);
  return (
    `frame diff: ${total ? ((identical / total) * 100).toFixed(1) : '-'}% of ${total} villager pixels identical ` +
    `across ${frames.length} frames (max ${(MAX_IDENTICAL_VILLAGER_SHARE * 100).toFixed(0)}%), ` +
    `${new Set(frames.map(indicatorKey)).size} distinct work-progress/carry indicators`
  );
}

/** What is wrong with a watched sequence's frames (in time order). [] when live. */
export function frameDiffProblems(frames, maxIdenticalShare = MAX_IDENTICAL_VILLAGER_SHARE) {
  const problems = [];
  const { identical, total } = identicalVillagerShare(frames);
  if (total === 0) {
    problems.push(`no villager drawn in ${frames.length} frames: nothing shows the villagers move`);
  } else if (identical / total > maxIdenticalShare) {
    problems.push(
      `${((identical / total) * 100).toFixed(1)}% of the villager pixels stayed identical across ${frames.length} frames ` +
        `(max ${(maxIdenticalShare * 100).toFixed(0)}%): the villagers look frozen`,
    );
  }
  const keys = new Set(frames.map(indicatorKey));
  if (frames.length >= 2 && keys.size === 1) {
    const f = frames[0];
    problems.push(
      `the work-progress/carry indicator never changed in ${frames.length} frames ` +
        `(${f.villagers.filter((v) => v.carry).length} carrying, stockpile ${f.progress?.stockpileGoods ?? 0} goods)`,
    );
  }
  return problems;
}

/** The saved frames of the watch whose capture was `out` (out-t<N>s.png with
 *  its .json), in time order. */
export function savedWatchFrames(out) {
  const dir = dirname(resolve(out));
  const stem = basename(out).replace(/\.png$/i, '');
  const pattern = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-t(\\d+)s\\.png$`);
  return readdirSync(dir)
    .map((name) => ({ name, at: Number(pattern.exec(name)?.[1] ?? NaN) }))
    .filter((f) => Number.isFinite(f.at))
    .sort((a, b) => a.at - b.at)
    .map(({ name }) => {
      const file = join(dir, name);
      return diffFrame(readFileSync(file), JSON.parse(readFileSync(watchDataPath(file), 'utf8')));
    });
}

function main() {
  const out = process.argv[2];
  if (!out) {
    console.error('usage: node scripts/screenshot-frame-diff.mjs <out.png> (reads out-t<N>s.png + .json)');
    process.exitCode = 1;
    return;
  }
  const frames = savedWatchFrames(out);
  console.log(`screenshot-frame-diff: ${frameDiffSummary(frames)}`);
  const problems = frames.length < 2 ? [`${frames.length} saved frames for ${out}: need 2 or more`] : frameDiffProblems(frames);
  if (problems.length > 0) {
    console.error(`screenshot-frame-diff: watched sequence is not live:\n  ${problems.join('\n  ')}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
