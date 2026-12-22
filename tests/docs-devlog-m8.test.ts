/**
 * docs/devlog/m8.md is the milestone summary: its art, typecheck and manifest
 * claims must match what the tools report now, not what they reported when it
 * was first written (776 entries, coloured placeholders, tsc errors in
 * construction.ts). The manifest numbers are read from the same composed
 * manifest `node scripts/validate-manifest.js` reads, so adding or replacing
 * art makes this test fail until the devlog is updated.
 *
 * Every other devlog may keep a dated record of an older count, but a total
 * manifest count that differs from today's must say it is historical.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readManifest } from '../scripts/manifest-read.js';

const ROOT = resolve(__dirname, '..');
const DEVLOG = resolve(ROOT, 'docs/devlog');
const M8 = readFileSync(resolve(DEVLOG, 'm8.md'), 'utf8');

type Entry = { standIn?: boolean };
const composed = readManifest(ROOT).manifest;
if (composed === null) throw new Error('assets/manifest.json did not compose');
const assets: Record<string, Entry> = composed.assets;
const keys = Object.keys(assets);
const standIns = keys.filter((k) => assets[k].standIn === true);

/** The building or villager variant a stand-in key belongs to. */
function family(key: string): string {
  const parts = key.split('/');
  return parts[0] === 'building' ? parts[1] : parts[1].replace(/^villager_/, '');
}

function numbers(text: string, pattern: RegExp): number[] {
  return [...text.matchAll(pattern)].map((m) => Number(m[1].replace(/,/g, '')));
}

describe('docs/devlog/m8.md', () => {
  it('states the asset count validate-manifest prints', () => {
    const stated = numbers(M8, /\b(\d[\d,]*) (?:manifest|asset) entries\b/g);
    expect(stated.length).toBeGreaterThan(0);
    for (const n of stated) expect(n).toBe(keys.length);
  });

  it('states the stand-in count and names every building and villager variant with a stand-in', () => {
    const stated = numbers(M8, /\b(\d+) (?:art )?stand-ins?\b/g);
    expect(stated.length).toBeGreaterThan(0);
    for (const n of stated) expect(n).toBe(standIns.length);
    // Stand-ins are a known issue exactly while the manifest holds any, and
    // every family with a stand-in is named (none once all art is real).
    expect(/blocked on PixelLab credits/.test(M8)).toBe(standIns.length > 0);
    const families = [...new Set(standIns.map(family))];
    const missing = families.filter((f) => !new RegExp(`\\b${f}\\b`).test(M8));
    expect(missing).toEqual([]);
  });

  it.each([
    ['art files missing', /do not yet exist/i],
    ['coloured placeholders as the current look', /renders coloured/i],
    ['tsc errors in construction.ts', /pre-existing/i],
    ['the old 776-entry manifest', /\b776\b/],
    ['the old 466-test count', /\b466 tests\b/],
  ])('does not claim %s', (_what, stale) => {
    expect(M8).not.toMatch(stale);
  });
});

describe('docs/devlog manifest totals', () => {
  it('marks every total manifest count that differs from today as historical', () => {
    const stale: string[] = [];
    for (const file of readdirSync(DEVLOG).filter((f) => f.endsWith('.md'))) {
      const lines = readFileSync(resolve(DEVLOG, file), 'utf8').split('\n');
      // A fenced block of quoted output is historical when the paragraph that
      // introduces it says so.
      let inFence = false;
      let fenceHistorical = false;
      let current = ''; // the paragraph being read
      let previous = ''; // the last finished paragraph
      lines.forEach((line, i) => {
        if (line.trimStart().startsWith('```')) {
          inFence = !inFence;
          fenceHistorical = inFence && /at the time/i.test(current || previous);
          current = '';
          previous = '';
          return;
        }
        if (!inFence && line.trim() === '' && current !== '') {
          previous = current;
          current = '';
        } else if (!inFence && line.trim() !== '') {
          current += ` ${line}`;
        }
        // Totals as validate-manifest prints them ("N asset(s)", "N assets"),
        // or the whole manifest described as "N manifest entries mapping".
        const totals = numbers(line, /\b(\d+) (?:asset\(s\)|assets\b|manifest entries mapping\b)/g);
        const old = totals.filter((n) => n !== keys.length);
        const historical = /at the time/i.test(line) || (inFence && fenceHistorical);
        if (old.length > 0 && !historical) stale.push(`${file}:${i + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
    expect(stale).toEqual([]);
  });

  it('marks every claim of tsc errors in construction.ts as historical (tsc is clean now)', () => {
    const stale: string[] = [];
    for (const file of readdirSync(DEVLOG).filter((f) => f.endsWith('.md'))) {
      readFileSync(resolve(DEVLOG, file), 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/pre-existing/i.test(line) && /construction\.ts/.test(line) && !/at the time/i.test(line)) {
            stale.push(`${file}:${i + 1}`);
          }
        });
    }
    expect(stale).toEqual([]);
  });
});
