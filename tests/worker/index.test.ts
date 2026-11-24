import { describe, it, expect } from 'vitest';
import { init, tick, state } from '../../src/worker/index.js';

describe('worker init/tick: re-init edge case and invalid input', () => {
  it('resets the tick counter on re-initialization', () => {
    init();
    expect(tick()).toBe(1);
    expect(tick()).toBe(2);
    init(); // new world / reset must restart the clock
    expect(tick()).toBe(1); // not 3: previous run must not leak
    expect(state().tickCount).toBe(1);
  });

  it('rejects an invalid seed', () => {
    expect(() => init(NaN as unknown as number)).toThrow(TypeError);
    expect(() => init(Infinity as unknown as number)).toThrow(TypeError);
    expect(() => init('42' as unknown as number)).toThrow(TypeError);
  });

  it('rejects an invalid config', () => {
    expect(() => init(1, 'not an object' as unknown as object)).toThrow(
      TypeError,
    );
    expect(() => init(1, null as unknown as object)).toThrow(TypeError);
    expect(() => init(1, 42 as unknown as object)).toThrow(TypeError);
  });

  it('accepts a valid seed and config and resets state', () => {
    init(7, { foo: 1 });
    expect(tick()).toBe(1);
    init(7, { foo: 1 });
    expect(tick()).toBe(1);
    expect(state().tickCount).toBe(1);
  });
});
