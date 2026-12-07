/**
 * Regression: a father who dies while his wife is pregnant is still the
 * child's father. Since disease can kill, this happens in ordinary runs, and
 * the child used to be recorded fatherless (recordChild rejected a dead
 * father), breaking the M4 rule that every born child has both parent links.
 */
import { describe, it, expect } from 'vitest';
import { Genealogy } from '../../src/sim/genealogy.js';

describe('genealogy: posthumous child', () => {
  it('links a child to a father who died during gestation', () => {
    const g = new Genealogy(1);
    g.init(2);
    const [father, mother] = g.getVillagers();
    expect(father.sex).toBe('male');
    expect(mother.sex).toBe('female');
    expect(g.recordDeathById(father.id, 'disease')).toBe(true);

    const childId = g.recordChild(mother.id, father.id, 100, 'female');

    const child = g.getVillagers()[childId];
    expect(child.father).toBe(father.id);
    expect(child.mother).toBe(mother.id);
    expect(g.getVillagers()[father.id].children).toContain(childId);
  });

  it('still rejects a father id that does not exist', () => {
    const g = new Genealogy(1);
    g.init(2);
    expect(() => g.recordChild(1, 99, 100)).toThrow(RangeError);
  });

  it('still rejects a dead mother', () => {
    const g = new Genealogy(1);
    g.init(2);
    g.recordDeathById(1, 'disease');
    expect(() => g.recordChild(1, 0, 100)).toThrow(RangeError);
  });
});
