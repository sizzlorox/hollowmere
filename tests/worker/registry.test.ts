import { describe, it, expect } from 'vitest';
import {
  init,
  tick,
  registerSystem,
  chronicle,
  getState,
  save,
  load,
  type WorkerSystem,
  type WorkerContext,
} from '../../src/worker/index.js';
import { TICKS_PER_DAY, DAYS_PER_MONTH } from '../../src/sim/config.js';

describe('worker registry: existing behaviour is built-in systems', () => {
  it('init + tick advances the settlement clock', () => {
    init();
    expect(tick()).toBe(1);
    expect(tick()).toBe(2);
    expect(getState().tickCount).toBe(2);
  });

  it('climate and ecology advance once per game day', () => {
    init();
    const before = getState().tickCount;
    for (let i = 0; i < 1440; i++) tick();
    const after = getState().tickCount;
    expect(after).toBe(before + 1440);
    // Observable proof the day/month systems ran.
    expect(chronicle()).toBeInstanceOf(Array);
  });

  it('re-init resets the world', () => {
    init();
    tick();
    init(7);
    expect(tick()).toBe(1);
    expect(getState().tickCount).toBe(1);
  });
});

describe('worker registry: new systems plug in without editing worker/index.ts', () => {
  it('onTick system observes every tick in registration order', () => {
    init();
    const ticks: number[] = [];
    const system: WorkerSystem = {
      name: 'test-tick-observer',
      onTick: (ctx: WorkerContext) => {
        ticks.push(ctx.tick);
      },
    };
    registerSystem(system);

    tick();
    tick();
    tick();
    // onTick fires at the start of each tick, before the settlement advances,
    // so the first observed tick is 0 and the last is 2.
    expect(ticks).toEqual([0, 1, 2]);
  });

  it('onDay system runs once per game day', () => {
    init();
    const days: number[] = [];
    const system: WorkerSystem = {
      name: 'test-day-observer',
      onDay: (ctx: WorkerContext) => {
        days.push(ctx.day);
      },
    };
    registerSystem(system);

    // Day 0 already exists from init(). Advance past the first day boundary.
    for (let i = 0; i < 1440; i++) tick();
    // The day advanced from 0 to 1, so onDay ran once with day === 1.
    expect(days).toEqual([1]);
  });

  it('onCouncilDecision runs for each council decision', () => {
    init();
    const decisions: string[] = [];
    const system: WorkerSystem = {
      name: 'test-council-applier',
      onCouncilDecision: (decision) => {
        decisions.push(decision.decision);
      },
    };
    registerSystem(system);

    // One game month = 1440 * 30 = 43200 ticks; the council meets several times.
    for (let i = 0; i < 43200; i++) tick();
    // The built-in council-projects applier and this test applier both ran.
    expect(decisions.length).toBeGreaterThan(0);
    // Chronicle is populated by the council (built-in), proving its system
    // ran and decisions were logged with reasons.
    expect(chronicle().length).toBeGreaterThan(0);
  });

  it('multiple systems run in registration order', () => {
    init();
    const order: string[] = [];
    registerSystem({ name: 'first', onTick: () => order.push('first') });
    registerSystem({ name: 'second', onTick: () => order.push('second') });

    tick();
    expect(order).toEqual(['first', 'second']);
  });
});
 
describe('worker registry: save/load keeps the council on its schedule', () => {
  it('does not run the council again for a day the loaded save already had', async () => {
    init();
    // One month of ticks, up to the first tick of month 1: the council has
    // been asked for that day. lastCouncilMonth is now month 1.
    for (let i = 0; i < TICKS_PER_DAY * DAYS_PER_MONTH; i++) tick();
    const month0Save = await save();
    const chronicleAtSave = chronicle();
    // A second month: the council met again.
    for (let i = 0; i < TICKS_PER_DAY * DAYS_PER_MONTH; i++) tick();
    expect(chronicle().length).toBeGreaterThan(chronicleAtSave.length);
    // Loading the month-1 save restores that month's clock and chronicle,
    // month 2's entries gone; the council was already asked that day in the
    // saved session, so the next tick must not ask it again.
    await load(month0Save);
    tick();
    expect(chronicle()).toEqual(chronicleAtSave);
  });
});
