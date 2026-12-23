/**
 * The art budget ledger (docs/devlog/art-budget.md) keeps a "Remaining art" table: the
 * stand-in entries still in the manifest that wait for real PixelLab generations, by
 * fragment. A stand-in is an entry made without a paid generation in place of one:
 * - any entry with a `derivation` (made by a script from other art), or
 * - a `building/...` entry drawn with the free `pixelart_workbench` (an edit of another state).
 *
 * The table is what the human is asked to fund, so it must match the manifest: when art is
 * generated (or more is derived) the counts change and this test fails until the table is
 * updated.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const REPO = join(__dirname, '..', '..');
const FRAGMENTS = join(REPO, 'assets', 'manifest.d');
const LEDGER = join(REPO, 'docs', 'devlog', 'art-budget.md');

type Entry = { derivation?: unknown; pixellab?: { tool?: string } };

function isStandIn(key: string, e: Entry): boolean {
  if (e.derivation !== undefined) return true;
  return key.startsWith('building/') && e.pixellab?.tool === 'pixelart_workbench';
}

function manifestStandIns(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of readdirSync(FRAGMENTS).filter((n) => n.endsWith('.json')).sort()) {
    const assets = JSON.parse(readFileSync(join(FRAGMENTS, f), 'utf8')).assets as Record<string, Entry>;
    const n = Object.entries(assets).filter(([k, e]) => isStandIn(k, e)).length;
    if (n > 0) out[f] = n;
  }
  return out;
}

/** Rows of the table under "## Remaining art": fragment file -> stand-in count, plus the total. */
function ledgerTable(): { rows: Record<string, number>; total: number | undefined } {
  const md = readFileSync(LEDGER, 'utf8');
  const start = md.indexOf('\n## Remaining art');
  expect(start, 'art-budget.md has a "## Remaining art" section').toBeGreaterThan(-1);
  const end = md.indexOf('\n## ', start + 1);
  const section = md.slice(start, end === -1 ? undefined : end);
  const rows: Record<string, number> = {};
  let total: number | undefined;
  for (const line of section.split('\n')) {
    const cells = line.split('|').map((c) => c.trim());
    if (cells.length < 4) continue;
    const name = cells[1].replace(/`/g, '');
    const count = Number(cells[3].replace(/\*/g, ''));
    if (/^\*\*total\*\*$/i.test(cells[1])) total = count;
    else if (name.endsWith('.json') && Number.isFinite(count)) rows[name] = count;
  }
  return { rows, total };
}

describe('remaining art table in the art budget ledger', () => {
  it('recognises both kinds of stand-in (so an empty table means none are left, not a blind check)', () => {
    // Task 50 (2026-12-21) replaced the villager and building stand-ins, so the
    // detector is pinned on the shapes they had.
    expect(isStandIn('animation/villager_moss/walk', { derivation: { script: 'scripts/derive-villager-variant.js' } })).toBe(true);
    expect(isStandIn('building/smithy/damaged', { pixellab: { tool: 'pixelart_workbench' } })).toBe(true);
    expect(isStandIn('building/smithy/damaged', { pixellab: { tool: 'create_object_state' } })).toBe(false);
    expect(isStandIn('animation/villager_moss/walk', { pixellab: { tool: 'animate_character' } })).toBe(false);
    expect(isStandIn('animation/villager_moss/walk', { pixellab: { tool: 'pixelart_workbench' } })).toBe(false);
  });

  it('finds only the script-laid worn earth edges: 14 corner masks in each of 3 seasons (devlog 54)', () => {
    expect(manifestStandIns()).toEqual({ 'worn-earth.json': 42 });
  });

  it('reads the fragments it counts (the manifest is not empty)', () => {
    expect(readdirSync(FRAGMENTS).filter((n) => n.endsWith('.json')).length).toBeGreaterThan(5);
  });

  it('lists exactly the fragments with stand-ins, with the manifest counts', () => {
    expect(ledgerTable().rows).toEqual(manifestStandIns());
  });

  it('states a total equal to the sum of the stand-ins', () => {
    const sum = Object.values(manifestStandIns()).reduce((a, b) => a + b, 0);
    expect(ledgerTable().total).toBe(sum);
  });
});
