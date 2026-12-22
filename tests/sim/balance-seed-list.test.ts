import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { balanceReportName, parseSeeds } from '../../src/sim/balance.js';

// `npm run balance -- --seeds 15,23,43,45` re-runs the seeds a report failed,
// without running every seed below them.
describe('balance --seeds', () => {
  it('a count runs seeds 0..n-1', () => {
    expect(parseSeeds('3', 50)).toEqual([0, 1, 2]);
  });

  it('defaults to the fallback count', () => {
    expect(parseSeeds(undefined, 2)).toEqual([0, 1]);
  });

  it('a comma list runs exactly those seeds', () => {
    expect(parseSeeds('15,23,43,45', 50)).toEqual([15, 23, 43, 45]);
  });

  it('a list may hold seed 0', () => {
    expect(parseSeeds('0,7', 50)).toEqual([0, 7]);
  });

  it('rejects junk in a list', () => {
    expect(() => parseSeeds('15,x', 50)).toThrow(TypeError);
    expect(() => parseSeeds('15,-1', 50)).toThrow(TypeError);
    expect(() => parseSeeds('0', 50)).toThrow(TypeError);
  });
});

// A file name holds 255 characters; writing a longer one fails with ENOENT or
// ENAMETOOLONG after the whole run, and the report is lost.
describe('balance report file name', () => {
  const range = (from: number, n: number): number[] => Array.from({ length: n }, (_, i) => from + i);

  it('names a count run and a short list by their seeds', () => {
    expect(balanceReportName(range(0, 50), false, 15, false)).toBe('balance_seed50_years15.json');
    expect(balanceReportName([15, 23], true, 15, true)).toBe('balance_seeds15-23_years15_partial.json');
  });

  it('a long list still gets a file name that can be written', () => {
    const name = balanceReportName(range(100, 80), true, 50, true);
    expect(name.length).toBeLessThanOrEqual(255);
    const dir = mkdtempSync(join(tmpdir(), 'balance-name-'));
    try {
      writeFileSync(join(dir, name), '{}');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('two long lists of the same size and ends get different names', () => {
    const a = range(100, 80);
    const b = [...a.slice(0, 40), 999, ...a.slice(41)];
    expect(balanceReportName(a, true, 15, false)).not.toBe(balanceReportName(b, true, 15, false));
  });
});
