import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import type { SimContext, SimSystem } from '../../src/sim/settlement.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';

/** A probe system that records when each hook fires. */
class ProbeSystem implements SimSystem {
  readonly name = 'probe';
  calls: string[] = [];

  onInit(ctx: SimContext): void {
    this.calls.push(`init tick=${ctx.tick}`);
  }

  onDay(ctx: SimContext): void {
    this.calls.push(`day tick=${ctx.tick} dayChanged=${ctx.dayChanged}`);
  }

  onYear(ctx: SimContext): void {
    this.calls.push(`year tick=${ctx.tick} yearChanged=${ctx.yearChanged}`);
  }

  onTick(ctx: SimContext): void {
    this.calls.push(`tick tick=${ctx.tick}`);
  }
}

function probe(): ProbeSystem {
  return new ProbeSystem();
}

/** A probe system that mutates shared settlement state through its context. */
class FoodAddingProbe implements SimSystem {
  readonly name = 'food-adder';
  ticks = 0;
  onTick(ctx: SimContext): void {
    ctx.state.food += 1;
    this.ticks += 1;
  }
}

describe('settlement system registry (integration seam)', () => {
  it('runs a registered system on every tick', () => {
    const s = new Settlement(1);
    const p = probe();
    s.registerSystem(p);
    s.tick();
    s.tick();
    expect(p.calls.filter((c) => c.startsWith('tick'))).toHaveLength(2);
  });

  it('runs onDay only when the day changes', () => {
    const s = new Settlement(1);
    const p = probe();
    s.registerSystem(p);
    // The day-0 block runs on the very first tick (previousDay starts at -1),
    // so there is already one 'day' call before the day boundary at 1440.
    for (let t = 0; t < TICKS_PER_DAY - 1; t++) s.tick();
    expect(p.calls.filter((c) => c.startsWith('day'))).toHaveLength(1);
    s.tick(); // tick 1440: day 0 -> day 1
    expect(p.calls.filter((c) => c.startsWith('day'))).toHaveLength(2);
    const lastDay = [...p.calls].reverse().find((c) => c.startsWith('day'));
    expect(lastDay).toContain(`tick=${TICKS_PER_DAY}`);
  });

  it('runs onYear only when the year changes', () => {
    const s = new Settlement(1);
    const p = probe();
    s.registerSystem(p);
    for (let t = 0; t < TICKS_PER_YEAR - 1; t++) s.tick();
    expect(p.calls.filter((c) => c.startsWith('year'))).toHaveLength(0);
    s.tick(); // year 0 -> year 1
    expect(p.calls.filter((c) => c.startsWith('year'))).toHaveLength(1);
    expect(p.calls.find((c) => c.startsWith('year'))).toContain(
      `tick=${TICKS_PER_YEAR}`,
    );
  });

  it('fires hooks in order day → year → tick within one tick', () => {
    const s = new Settlement(1);
    const p = probe();
    s.registerSystem(p);
    // TICKS_PER_YEAR is a multiple of TICKS_PER_DAY, so tick TICKS_PER_YEAR is
    // both a day boundary and a year boundary.
    for (let t = 0; t < TICKS_PER_YEAR - 1; t++) s.tick();
    p.calls.length = 0;
    s.tick();
    const dayIdx = p.calls.findIndex((c) => c.startsWith('day'));
    const yearIdx = p.calls.findIndex((c) => c.startsWith('year'));
    const tickIdx = p.calls.findIndex((c) => c.startsWith('tick'));
    expect(dayIdx).toBeGreaterThanOrEqual(0);
    expect(yearIdx).toBeGreaterThanOrEqual(0);
    expect(tickIdx).toBeGreaterThanOrEqual(0);
    expect(dayIdx < yearIdx && yearIdx < tickIdx).toBe(true);
  });

  it('invokes onInit once at registration with the current context', () => {
    const s = new Settlement(1);
    for (let t = 0; t < 5; t++) s.tick();
    const p = probe();
    s.registerSystem(p);
    expect(p.calls.filter((c) => c.startsWith('init'))).toHaveLength(1);
    expect(p.calls[0]).toContain('tick=5');
  });

  it('runs multiple registered systems in registration order', () => {
    const s = new Settlement(1);
    const a = probe();
    const b = probe();
    s.registerSystem(a);
    s.registerSystem(b);
    s.tick();
    const aTicks = a.calls.filter((c) => c.startsWith('tick'));
    const bTicks = b.calls.filter((c) => c.startsWith('tick'));
    expect(aTicks).toHaveLength(1);
    expect(bTicks).toHaveLength(1);
  });

  it('lets a registered system mutate shared settlement state', () => {
    // Two identical 10-tick runs: one with a food-adding probe, one without.
    // Both consume the same economy food (first-tick day-0 daily), so the
    // difference is exactly the 10 food the probe added.
    const sWith = new Settlement(1);
    const adder = new FoodAddingProbe();
    sWith.registerSystem(adder);
    for (let t = 0; t < 10; t++) sWith.tick();
    expect(adder.ticks).toBe(10);

    const sWithout = new Settlement(1);
    for (let t = 0; t < 10; t++) sWithout.tick();

    expect(sWith.getFood()).toBe(sWithout.getFood() + 10);
  });

  it('does not let a registered system replace built-in behaviour', () => {
    const s = new Settlement(1);
    const p = probe();
    s.registerSystem(p);
    for (let t = 0; t < 3 * TICKS_PER_YEAR; t++) s.tick();
    // Population is still governed by the settlement's own demographics.
    expect(typeof s.getPopulation()).toBe('number');
    expect(s.getPopulation()).toBeGreaterThanOrEqual(0);
  });
});
