import { describe, it, expect } from 'vitest';
import { Settlement } from '../../src/sim/settlement.js';
import { TICKS_PER_YEAR } from '../../src/sim/config.js';
import { fieldsBroughtIn, harvestHands, type HarvestLabourTuning } from '../../src/sim/needs.js';

// M6 (docs/devlog/27-acceptance-m6.md): no town ever collapsed. The harvest was
// farms × yield × weather whoever was left alive, so a famine that killed half
// the town left the survivors every field's crop and the hazard healed itself.
// A field needs hands to bring it in, and starving hands do less: a famine that
// thins the workforce shrinks the next harvest (the worker-shortage spiral).

const T: HarvestLabourTuning = {
  workersPerField: 4,
  childWorkShare: 0.25,
  elderWorkShare: 0.5,
  famineWorkShare: 0.5,
};

describe('harvest labour: hands and fields', () => {
  it('counts adults whole, children and elders by their share, infants not at all', () => {
    expect(harvestHands({ infant: 10, child: 0, adult: 0, elder: 0 }, false, T)).toBe(0);
    expect(harvestHands({ infant: 0, child: 4, adult: 6, elder: 2 }, false, T)).toBe(6 + 1 + 1);
  });

  it('starving hands bring in less during a famine', () => {
    const fed = harvestHands({ infant: 0, child: 4, adult: 6, elder: 2 }, false, T);
    expect(harvestHands({ infant: 0, child: 4, adult: 6, elder: 2 }, true, T)).toBe(fed * 0.5);
  });

  it('brings in every field when there are hands enough, and only what the hands can work otherwise', () => {
    expect(fieldsBroughtIn(5, 40, 4)).toBe(5);
    expect(fieldsBroughtIn(5, 10, 4)).toBe(2.5);
    expect(fieldsBroughtIn(5, 0, 4)).toBe(0);
    expect(fieldsBroughtIn(0, 10, 4)).toBe(0);
  });

  it('rejects nonsense tuning instead of dividing by zero', () => {
    expect(() => fieldsBroughtIn(5, 10, 0)).toThrow(RangeError);
  });
});

/** Food the first harvest adds to a settlement of `settlers` with `farms` fields
 *  (and `food` kg in store at tick 0, when given). */
function firstHarvestGain(seed: number, settlers: number, farms: number, food?: number): number {
  const s = new Settlement(seed, undefined, { settlers });
  s.setState({ ...s.getState(), farms, ...(food === undefined ? {} : { food }) });
  for (let t = 0; t < TICKS_PER_YEAR; t++) {
    const before = s.getFood();
    s.tick();
    const gain = s.getFood() - before;
    if (gain > 0) return gain;
  }
  throw new Error('no harvest in the first year');
}

describe('settlement harvest: a field needs hands', () => {
  it('a handful of settlers cannot bring in 60 fields: doubling the fields adds no food', () => {
    const thirty = firstHarvestGain(7, 8, 30);
    const sixty = firstHarvestGain(7, 8, 60);
    expect(thirty).toBeGreaterThan(0);
    expect(sixty).toBeCloseTo(thirty, 6);
  });

  it('with hands to spare, every field is brought in: two fields bring twice one', () => {
    // 20 founders are hands for several fields at any workersPerField the data
    // could sanely hold (<= 4), so a death before harvest changes nothing.
    const one = firstHarvestGain(7, 20, 1);
    const two = firstHarvestGain(7, 20, 2);
    // Same-day spoilage scales with the stock, so allow 1%.
    expect(Math.abs(two - 2 * one) / (2 * one)).toBeLessThan(0.01);
  });
});

describe('settlement harvest: only hands that starved work less', () => {
  // 20 settlers eat 2 kg a day, 540 kg until the harvest on day 270. Every
  // run has hands for all 10 fields when fed (workersPerField 2).
  const daysToHarvest = 270;
  const need = 20 * 0.1 * daysToHarvest;

  it('a town that rationed at 70 % (above the safe half) brings in the full harvest', () => {
    // Rationing spreads the store to the harvest, so it ends near empty: below
    // the famine reserve. Nobody went hungry enough to work less, though.
    const rationed = firstHarvestGain(7, 20, 10, 0.7 * need);
    const fed = firstHarvestGain(7, 20, 10, 1.3 * need);
    expect(rationed).toBeGreaterThan(0.9 * fed);
  });

  it('a save keeps whether the town starved since the harvest; an older save reads as fed', () => {
    const s = new Settlement(7, undefined, { settlers: 8 });
    s.setState({ ...s.getState(), starvedSinceHarvest: true });
    expect(s.getState().starvedSinceHarvest).toBe(true);
    const old = { ...s.getState() };
    delete old.starvedSinceHarvest;
    s.setState(old);
    expect(s.getState().starvedSinceHarvest).toBe(false);
    expect(() => s.setState({ ...old, starvedSinceHarvest: 1 as unknown as boolean })).toThrow(RangeError);
  });

  it('a town that starved (20 % rations) brings in less than a fed one', () => {
    const starved = firstHarvestGain(7, 20, 10, 0.2 * need);
    const fed = firstHarvestGain(7, 20, 10, 1.3 * need);
    expect(starved).toBeLessThan(0.6 * fed);
  });
});
