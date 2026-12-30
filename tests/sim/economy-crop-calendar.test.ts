/**
 * Seen in app-day495-work-running (seed 42, Y2 M5, summer): every town field
 * was bare soil. The economy resowed a field the day it was harvested, in any
 * season, and a field ordered in autumn grew through autumn and stalled over
 * winter, so its grain ripened in early summer and the field lay freshly sown
 * (stage 'sown', bare in the frame) for the rest of the summer.
 *
 * BRIEF: crops have planting windows. A field is sown once a year in spring,
 * grows through the summer and is harvested at summer's end; a harvested
 * field lies bare until the next sowing. Poor soil gives a smaller harvest,
 * not a later one.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { EconomySystem, fieldSown, FULL_TABLE } from '../../src/sim/economy.js';
import { init, fastForward } from '../../src/worker/index.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import { ww } from '../../src/worker/state.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

const DAYS_PER_YEAR = TICKS_PER_YEAR / TICKS_PER_DAY;
const SEASON_DAYS = DAYS_PER_YEAR / 4;

/** Run the economy one game day at a time (only the daily step grows fields),
 *  with the season the clock gives that day. Calls `each(day)` after each day. */
function runDays(econ: EconomySystem, fromDay: number, days: number, each?: (day: number) => void): void {
  for (let d = fromDay; d < fromDay + days; d++) {
    const season = Math.floor((d % DAYS_PER_YEAR) / SEASON_DAYS);
    econ.tick(d * TICKS_PER_DAY, season, 0, true, undefined, FULL_TABLE);
    each?.(d);
  }
}

/** Crop growth quarters as the renderer names them (render-state cropStage). */
function quarter(growth: number): number {
  return Math.min(3, Math.floor(growth * 4));
}

describe('economy: fields follow the farming year', () => {
  it.each([0.6, 1])(
    'a field sown in spring (fertility %s) shows a crop all summer and is harvested at its end',
    (fertility) => {
      const econ = new EconomySystem(5);
      econ.addField('grain');
      econ.setState({ ...econ.getState(), fields: [{ crop: 'grain', growth: 0, fertility, plantedDay: null }] });
      runDays(econ, 0, SEASON_DAYS); // spring: sown
      expect(fieldSown(econ.getFields()[0])).toBe(true);
      let harvestDay = -1;
      const summerQuarters: number[] = [];
      runDays(econ, SEASON_DAYS, 2 * SEASON_DAYS, (d) => {
        const f = econ.getFields()[0];
        if (harvestDay < 0 && econ.getStock('grain') > 0) harvestDay = d;
        // From the second week of summer the crop is up: sprouting or later.
        if (d >= SEASON_DAYS + 7 && d < 2 * SEASON_DAYS) summerQuarters.push(fieldSown(f) ? quarter(f.growth) : -1);
      });
      expect(Math.min(...summerQuarters)).toBeGreaterThanOrEqual(1);
      // Mid-summer (Y M5, the day-495 frame) the crop is still growing, not ripe or cut.
      const mid = SEASON_DAYS + DAYS_PER_MONTH + 15;
      expect(harvestDay).toBeGreaterThan(mid);
      // Harvested by the first weeks of autumn, whatever the soil.
      expect(harvestDay).toBeGreaterThan(0);
      expect(harvestDay).toBeLessThan(2 * SEASON_DAYS + 21);
      // Poor soil: a smaller harvest.
      expect(econ.getStock('grain')).toBeLessThanOrEqual(simData.agriculture.fieldYieldKg * fertility + 1e-9);
    },
  );

  it('a harvested field lies bare through autumn and winter and is sown again next spring', () => {
    const econ = new EconomySystem(6);
    econ.addField('grain');
    econ.setState({ ...econ.getState(), fields: [{ crop: 'grain', growth: 0.999, fertility: 0.9, plantedDay: null }] });
    runDays(econ, 2 * SEASON_DAYS, 1); // first day of autumn: harvested
    expect(econ.getStock('grain')).toBeGreaterThan(0);
    const growthAfter: number[] = [];
    runDays(econ, 2 * SEASON_DAYS + 1, 2 * SEASON_DAYS - 1, () => growthAfter.push(econ.getFields()[0].growth));
    expect(fieldSown(econ.getFields()[0])).toBe(false);
    expect(Math.max(...growthAfter)).toBe(0);
    runDays(econ, DAYS_PER_YEAR, SEASON_DAYS); // next spring
    expect(fieldSown(econ.getFields()[0])).toBe(true);
    expect(econ.getFields()[0].growth).toBeGreaterThan(0);
  });

  it('a field ordered in autumn waits for spring instead of growing into the winter frost', () => {
    const econ = new EconomySystem(7);
    econ.addField('grain');
    runDays(econ, 2 * SEASON_DAYS, 2 * SEASON_DAYS);
    const f = econ.getFields()[0];
    expect(f.crop).toBe('grain');
    expect(fieldSown(f)).toBe(false);
    expect(f.growth).toBe(0);
  });

  it('sowing records the day of the year it happened', () => {
    const econ = new EconomySystem(8);
    econ.addField('grain');
    runDays(econ, DAYS_PER_YEAR, SEASON_DAYS); // the second spring
    const planted = econ.getFields()[0].plantedDay;
    expect(planted).not.toBeNull();
    expect(planted!).toBeGreaterThanOrEqual(0);
    expect(planted!).toBeLessThan(SEASON_DAYS);
  });

  it('the grain forecast counts one harvest a year per field', () => {
    const econ = new EconomySystem(9);
    econ.addField('grain');
    const fertility = econ.getFields()[0].fertility;
    expect(econ.getProductionPerMonth().get('grain')).toBeCloseTo(
      (simData.agriculture.fieldYieldKg * fertility) / (DAYS_PER_YEAR / DAYS_PER_MONTH),
    );
  });
});

/**
 * Seen in app-day495-work (seed 42, Y2 M5): of the town's three fields only
 * the first ever had a farmer; both its farming jobs went to it and the
 * other two grew with nobody working them all year (inspect one: no
 * workers). The big bare cross in that frame is a natural dirt patch, not a
 * field; the town's fields are the plots by the houses.
 *
 * BRIEF: every field has its own state and a farmer tends it. From the start
 * of the farming year (spring: readied, then sown in SOWING_MONTH) until it
 * is harvested, every field plot of a town of 8+ people has a farmer working
 * it at the latest FIELD_GRACE_DAYS after the plot is laid out, and through
 * the summer it has a crop in the ground. A field resting fallow (no crop)
 * needs no hands.
 */
describe('seed 42, Y2: no field lies untended in the farming year', () => {
  const FIELD_GRACE_DAYS = 2;
  /** Late Y1 autumn: seed 42 lays its first field out in Y1 autumn, so a
   *  single jump to here skips no farming season (daily steps cost twice). */
  const FIRST_DAY = 3 * SEASON_DAYS - 30;
  const LAST_DAY = DAYS_PER_YEAR + 2 * SEASON_DAYS - 1; // end of Y2 summer
  type Gap = { day: number; field: number; crop: string | null; sown: boolean; workers: number };
  const unworked: Gap[] = [];
  const unsownInSummer: Gap[] = [];
  let samples = 0;

  beforeAll(() => {
    init(42);
    const settlement = ww.settlement!;
    const firstSeen = new Map<number, number>();
    for (let day = FIRST_DAY; day <= LAST_DAY; day++) {
      fastForward(day * TICKS_PER_DAY + 10 * 60);
      const season = Math.floor((day % DAYS_PER_YEAR) / SEASON_DAYS);
      const plots = settlement
        .getBuildingSites()
        .flatMap((s, id) => (s.typeId === 'field' ? [{ id, entity: s.entity }] : []));
      for (const p of plots) if (!firstSeen.has(p.entity)) firstSeen.set(p.entity, day);
      // Spring and summer only: after the harvest a field lies bare by design.
      if (season > 1 || settlement.getState().population < 8) continue;
      const fields = settlement.getFields();
      plots.forEach((p, i) => {
        const f = fields[i];
        if (!f || f.crop === null || day - firstSeen.get(p.entity)! < FIELD_GRACE_DAYS) return;
        const workers = buildingAgent(p.id)?.workers.length ?? 0;
        const gap = { day, field: i, crop: f.crop, sown: f.sown, workers };
        samples++;
        if (workers === 0) unworked.push(gap);
        // A plot laid out once summer has begun waits for the spring sowing.
        const laidBySummer = firstSeen.get(p.entity)! < DAYS_PER_YEAR + SEASON_DAYS;
        if (season === 1 && laidBySummer && !f.sown) unsownInSummer.push(gap);
      });
    }
  }, 600_000);

  it('the town has fields in its second farming year', () => {
    // Three fields through Y2 spring and summer: well over a season of samples.
    expect(samples).toBeGreaterThan(2 * SEASON_DAYS);
  });

  it('every field has a farmer working it from spring until its harvest', () => {
    expect(unworked.slice(0, 8)).toEqual([]);
  });

  it('every field has a crop in the ground all summer', () => {
    expect(unsownInSummer.slice(0, 8)).toEqual([]);
  });
});
