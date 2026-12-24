/** The judgement of scripts/check-save.mjs: when a loaded game is not the
 *  saved one, on made-up saves. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { differences, saveProblems } from '../scripts/check-save.mjs';

describe('check-save', () => {
  const file = { state: { food: 3, jobs: [[1, 'field'], [2, null]] } };
  const rows = ['Fire', 'Storm'];

  it('names each field that differs, a missing one and a null included', () => {
    expect(differences(file, structuredClone(file))).toEqual([]);
    expect(differences(file, { state: { food: 4, jobs: [[1, 'field'], [2, {}]] } })).toEqual(['save.state.food', 'save.state.jobs.1.1']);
    expect(differences(file, { state: { food: 3 } })).toEqual(['save.state.jobs']);
    expect(differences({ a: [] }, { a: {} })).toEqual(['save.a']);
  });

  it('stops at the limit', () => {
    expect(differences([1, 2, 3, 4], [5, 6, 7, 8], 2)).toHaveLength(2);
  });

  it('passes the same town and fails lost rows, a changed state and strikes never listed', () => {
    expect(saveProblems({ rows, file }, { rows: [...rows], file: structuredClone(file) })).toEqual([]);
    expect(saveProblems({ rows, file }, { rows: [], file })).toEqual([expect.stringMatching(/rows changed/)]);
    expect(saveProblems({ rows, file }, { rows, file: { state: {} } })).toEqual([expect.stringMatching(/save\.state\.food/)]);
    expect(saveProblems({ rows: [], file }, { rows: [], file })).toEqual([expect.stringMatching(/only 0 disaster row/)]);
  });
});
