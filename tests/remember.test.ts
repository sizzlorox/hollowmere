import { describe, expect, it } from 'vitest';
import { rememberLast } from '../src/sim/remember.js';

describe('rememberLast', () => {
  it('works again only when the subject is another one', () => {
    const seen: number[][] = [];
    const total = rememberLast((list: number[]) => {
      seen.push(list);
      return list.reduce((a, b) => a + b, 0);
    });
    const a = [1, 2];
    const b = [1, 2];
    expect([total(a), total(a), total(b), total(a)]).toEqual([3, 3, 3, 3]);
    expect(seen).toHaveLength(3);
    expect(seen[1]).toBe(b);
  });

  it('remembers an answer of undefined too', () => {
    let asked = 0;
    const nothing = rememberLast((_: object) => void asked++);
    const subject = {};
    nothing(subject);
    nothing(subject);
    expect(asked).toBe(1);
  });
});
