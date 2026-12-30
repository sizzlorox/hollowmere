/**
 * docs/devlog/33-seasons.md describes the committed four-season frames in
 * docs/devlog/33-seasons/. Its stand-in and placeholder numbers must be the
 * ones the run wrote (docs/devlog/season-shots.json) and the manifest holds
 * now, so a re-shoot or an art change that moves them fails until the note
 * is updated. Every frame of the seasons set must be linked and on disk.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../scripts/manifest-read.js';
import { shotSet, type ShotResult } from '../scripts/season-shots-plan.js';
import simData from '../data/tuning.js';

const ROOT = resolve(__dirname, '..');
const DEVLOG = resolve(ROOT, 'docs/devlog');
const NOTE = resolve(DEVLOG, '33-seasons.md');
const doc = existsSync(NOTE) ? readFileSync(NOTE, 'utf8') : '';
const { results } = JSON.parse(readFileSync(resolve(DEVLOG, 'season-shots.json'), 'utf8')) as { results: ShotResult[] };

const composed = readManifest(ROOT).manifest as { assets: Record<string, { standIn?: boolean }> } | null;
if (composed === null) throw new Error('assets/manifest.json did not compose');
const manifestStandIns = Object.values(composed.assets).filter((a) => a.standIn === true).length;

/** Every number the note states before `phrase`, e.g. "92 stand-in frames". */
function stated(phrase: string): number[] {
  return [...doc.matchAll(new RegExp(`\\*{0,2}(\\d+)\\*{0,2} ${phrase}`, 'g'))].map((m) => Number(m[1]));
}

describe('docs/devlog/33-seasons.md', () => {
  it('exists', () => {
    expect(doc, 'docs/devlog/33-seasons.md').not.toBe('');
  });

  it('links every frame of the seasons set, and each linked frame is on disk', () => {
    for (const shot of shotSet('seasons', simData.calendar).shots) {
      expect(doc, shot.name).toContain(`33-seasons/${shot.name}.png`);
    }
    for (const m of doc.matchAll(/\]\((33-seasons\/[^)]+\.png)\)/g)) {
      expect(existsSync(resolve(DEVLOG, m[1])), m[1]).toBe(true);
    }
  });

  it('states the stand-in frames and keys the run reported, and nothing else', () => {
    const frames = results.reduce((n, r) => n + (r.standInCount ?? 0), 0);
    const keys = new Set(results.flatMap((r) => Object.keys(r.standInKeys ?? {}))).size;
    expect(stated('stand-in frames')).toEqual([frames]);
    expect(stated('stand-in keys')).toEqual([keys]);
  });

  it('states the manifest stand-in count validate-manifest reports', () => {
    expect(stated('stand-in manifest entries')).toEqual([manifestStandIns]);
  });

  it('states zero placeholders, and the run drew none', () => {
    expect(results.every((r) => r.placeholderCount === 0)).toBe(true);
    expect(stated('placeholders')).toEqual([0]);
  });
});
