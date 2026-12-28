/**
 * scripts/rooflines.mts: writes assets/rooflines.json, the skyline of every
 * building sprite in the art manifest (npm run rooflines). Run it after adding
 * or changing building art. What it is for: src/renderer/roofline.ts.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { measureRoofline, type Roofline } from '../src/renderer/roofline.js';
import type { AssetEntry } from '../src/renderer/art.js';
import { readManifest } from './manifest-read.js';
import { decodePng } from './png-pixels.js';
import { isMain } from './is-main.mjs';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Every building key of the manifest under `root`, measured on its PNG. */
export function measureRooflines(root: string = ROOT): Record<string, Roofline> {
  const { assets } = readManifest(root).manifest as unknown as { assets: Record<string, AssetEntry> };
  const out: Record<string, Roofline> = {};
  for (const key of Object.keys(assets)
    .filter((k) => k.startsWith('building/'))
    .sort()) {
    const { file, frameData, paintedSmokeRows } = assets[key];
    out[key] = measureRoofline(
      decodePng(readFileSync(resolve(root, file))),
      frameData.frameWidth,
      frameData.frameHeight,
      paintedSmokeRows,
    );
  }
  return out;
}

if (isMain(import.meta.url)) {
  const lines = Object.entries(measureRooflines()).map(
    ([key, line]) => `  ${JSON.stringify(key)}: ${JSON.stringify(line)}`,
  );
  writeFileSync(resolve(ROOT, 'assets', 'rooflines.json'), `{\n${lines.join(',\n')}\n}\n`);
  console.log(`rooflines: measured ${lines.length} building sprites`);
}
