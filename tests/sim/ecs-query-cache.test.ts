import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/ecs.js';

/**
 * World.query reuses its result until a component is added or removed or an
 * entity destroyed. Every such change must show up in the next query, or
 * systems would act on stale entities.
 */
class A {
  constructor(...args: unknown[]) {
    this.v = Number(args[0] ?? 0);
  }
  v: number;
}
class B {
  constructor(..._args: unknown[]) {}
}

const ids = (w: World): number[] => [...w.query(A, B)].map(([e]) => e);

describe('ECS column', () => {
  it('stays the live view of a component after adds, replacements, removals and deaths', () => {
    const w = new World();
    const column = w.column(A); // taken before anyone holds the component
    const e1 = w.createEntity();
    const e2 = w.createEntity();
    expect(column[e1]).toBeUndefined();
    w.addComponent(e1, A, 1);
    w.addComponent(e2, A, 2);
    expect([column[e1]?.v, column[e2]?.v]).toEqual([1, 2]);
    w.addComponent(e1, A, 9);
    expect(column[e1]).toBe(w.getComponent(e1, A));
    expect(column[e1]?.v).toBe(9);
    w.removeComponent(e1, A);
    w.destroyEntity(e2);
    expect([column[e1], column[e2]]).toEqual([undefined, undefined]);
  });
});

describe('ECS reader', () => {
  it('reads what getComponent does in every world it is asked of, through adds, replacements and removals', () => {
    const readA = World.reader(A);
    const readB = World.reader(B);
    const [w, other] = [new World(), new World()];
    const e = w.createEntity();
    const o = other.createEntity();
    expect(readA(w, e)).toBeUndefined(); // before anyone holds the component
    w.addComponent(e, A, 1);
    other.addComponent(o, A, 2);
    expect([readA(w, e)?.v, readA(other, o)?.v]).toEqual([1, 2]);
    expect(readB(w, e)).toBeUndefined();
    w.addComponent(e, A, 9);
    expect(readA(w, e)).toBe(w.getComponent(e, A));
    w.removeComponent(e, A);
    other.destroyEntity(o);
    expect([readA(w, e), readA(other, o)]).toEqual([undefined, undefined]);
  });
});

describe('ECS query cache', () => {
  it('sees every add, replace, remove and destroy after a cached query', () => {
    const w = new World();
    const e1 = w.createEntity();
    const e2 = w.createEntity();
    w.addComponent(e1, A, 1);
    w.addComponent(e1, B);
    expect(ids(w)).toEqual([e1]);
    expect(ids(w)).toEqual([e1]); // cached

    w.addComponent(e2, B);
    expect(ids(w)).toEqual([e1]);
    w.addComponent(e2, A, 2);
    expect(ids(w)).toEqual([e1, e2]);

    // Replacing a component hands out the new instance.
    w.addComponent(e1, A, 9);
    const row = [...w.query(A)].find(([e]) => e === e1)!;
    expect(row[1].v).toBe(9);

    w.removeComponent(e1, B);
    expect(ids(w)).toEqual([e2]);
    w.destroyEntity(e2);
    expect(ids(w)).toEqual([]);
    expect([...w.query(A)].map(([e]) => e)).toEqual([e1]);
  });

  it('keeps different class lists apart, including order and prefixes', () => {
    const w = new World();
    const e = w.createEntity();
    w.addComponent(e, A, 1);
    expect([...w.query(A)].length).toBe(1);
    expect([...w.query(A, B)].length).toBe(0);
    expect([...w.query(B, A)].length).toBe(0);
    w.addComponent(e, B);
    expect([...w.query(A, B)][0]).toHaveLength(3);
    expect([...w.query(B, A)][0][1]).toBeInstanceOf(B);
  });

  it('returns a result callers cannot corrupt for the next caller', () => {
    const w = new World();
    w.addComponent(w.createEntity(), A, 1);
    const first = w.query(A) as unknown as unknown[];
    expect(() => first.pop()).toThrow();
    expect([...w.query(A)]).toHaveLength(1);
  });
});
