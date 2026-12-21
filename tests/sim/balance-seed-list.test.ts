import { describe, it, expect } from 'vitest';
import { parseSeeds } from '../../src/sim/balance.js';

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
