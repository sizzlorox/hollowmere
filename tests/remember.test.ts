import { describe, expect, it } from 'vitest';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { remember } from '../src/sim/remember.js';

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as () => void;

describe('remember', () => {
  it('works once for each subject, told apart by identity', () => {
    const seen: number[][] = [];
    const total = remember((list: number[]) => {
      seen.push(list);
      return list.reduce((a, b) => a + b, 0);
    });
    const a = [1, 2];
    const b = [1, 2];
    expect([total(a), total(a), total(b), total(a)]).toEqual([3, 3, 3, 3]);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(b);
  });

  it('works again when any other input differs, keeping only the last answer', () => {
    const worked: string[] = [];
    const label = remember((_town: object, day: number, name: string) => {
      worked.push(`${name} ${day}`);
      return worked.length;
    });
    const town = {};
    const asked = [
      label(town, 1, 'a'),
      label(town, 1, 'a'),
      label(town, 2, 'a'),
      label(town, 2, 'b'),
      label(town, 2, 'b'),
      label(town, 1, 'a'),
    ];
    expect(asked).toEqual([1, 1, 2, 3, 3, 4]);
    expect(worked).toEqual(['a 1', 'a 2', 'b 2', 'a 1']);
  });

  it('remembers an answer of undefined too', () => {
    let asked = 0;
    const nothing = remember((_: object) => void asked++);
    const subject = {};
    nothing(subject);
    nothing(subject);
    expect(asked).toBe(1);
  });

  it('lets go of a subject nobody else holds, even when the answer refers to it', async () => {
    const wrap = remember((world: object, _version: number) => ({ world }));
    const seen = ((): WeakRef<object> => {
      const world = {};
      wrap(world, 1);
      return new WeakRef(world);
    })();
    // A WeakRef holds its target until the job that made it is over.
    await new Promise((resolve) => setImmediate(resolve));
    collectGarbage();
    expect(seen.deref()).toBeUndefined();
  });
});
