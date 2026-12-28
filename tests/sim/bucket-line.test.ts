/** Who stands in a bucket line (src/sim/bucket-line.ts). */
import { describe, expect, it } from 'vitest';
import { formLine, type Hand } from '../../src/sim/bucket-line.js';
import type { Pt } from '../../src/sim/pathfind.js';

const PLACES: readonly Pt[] = [
  [1, 0],
  [2, 0],
];
const hand = (id: number, passing = false, at: Pt | null = null): Hand => ({ entity: id * 10, id, passing, at });

describe('formLine', () => {
  it('someone who wakes does not send a neighbour already passing buckets back to bed', () => {
    const line = formLine([hand(1), hand(2, true), hand(3, true)], PLACES);
    expect([...line.keys()]).toEqual([20, 30]);
  });

  it('takes the place of whoever leaves', () => {
    const line = formLine([hand(1), hand(3, true)], PLACES);
    expect([...line.keys()]).toEqual([10, 30]);
  });

  it('nobody changes places while the line picks up its buckets one by one', () => {
    const before = formLine([hand(1), hand(2), hand(3)], PLACES);
    expect(formLine([hand(1), hand(2, true), hand(3)], PLACES)).toEqual(before);
  });

  it('nobody passing buckets moves up for an elder who joins', () => {
    const line = formLine([hand(1), hand(2, true, [1, 0]), hand(3, true, [2, 0])], [...PLACES, [3, 0]]);
    expect(line).toEqual(
      new Map([
        [10, [3, 0]],
        [20, [1, 0]],
        [30, [2, 0]],
      ]),
    );
  });

  it('whoever stands where the line no longer runs takes a place left free', () => {
    const line = formLine([hand(1, true, [9, 9]), hand(2, true, [1, 0])], PLACES);
    expect(line).toEqual(
      new Map([
        [10, [2, 0]],
        [20, [1, 0]],
      ]),
    );
  });

  it('two on one tile do not both keep it', () => {
    const line = formLine([hand(1, true, [2, 0]), hand(2, true, [2, 0])], PLACES);
    expect(line).toEqual(
      new Map([
        [10, [2, 0]],
        [20, [1, 0]],
      ]),
    );
  });
});
