import { describe, it, expect } from 'vitest';
import { coalesce } from '../../src/renderer/coalesce.js';

/** A hand-cranked scheduler: callbacks run only when `flush()` is called. */
function manualScheduler() {
  const queued: Array<() => void> = [];
  return {
    schedule: (cb: () => void) => void queued.push(cb),
    pending: () => queued.length,
    flush: () => queued.splice(0).forEach((cb) => cb()),
  };
}

describe('coalesce: many requests before the next frame run the work once', () => {
  it('six observer replies in one batch render the panels once', () => {
    const s = manualScheduler();
    let renders = 0;
    const request = coalesce(() => renders++, s.schedule);
    for (let i = 0; i < 6; i++) request();
    expect(renders).toBe(0); // deferred to the next frame, not run inline
    expect(s.pending()).toBe(1);
    s.flush();
    expect(renders).toBe(1);
  });

  it('a request after the work ran schedules it again', () => {
    const s = manualScheduler();
    let renders = 0;
    const request = coalesce(() => renders++, s.schedule);
    request();
    s.flush();
    request();
    request();
    s.flush();
    expect(renders).toBe(2);
    s.flush();
    expect(renders).toBe(2);
  });

  it('a request made while the work runs is not lost', () => {
    const s = manualScheduler();
    let renders = 0;
    const request = coalesce(() => {
      renders++;
      if (renders === 1) request();
    }, s.schedule);
    request();
    s.flush();
    expect(renders).toBe(1);
    s.flush();
    expect(renders).toBe(2);
  });

  it('a throwing run does not wedge later requests', () => {
    const s = manualScheduler();
    let calls = 0;
    const request = coalesce(() => {
      calls++;
      if (calls === 1) throw new Error('panel failed');
    }, s.schedule);
    request();
    expect(() => s.flush()).toThrow('panel failed');
    request();
    s.flush();
    expect(calls).toBe(2);
  });
});
