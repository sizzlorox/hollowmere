/**
 * Villager needs move over a day and differ between villagers, as the
 * inspector shows them (worker villagerAgent, the inspector's source).
 *
 * Every inspected villager used to read 100% on every bar, mood included:
 * the needs inputs said everyone ate, drank and had company every minute of
 * the day, so hunger, thirst and social never left 1 and mood sat at 99% for
 * the whole town alike. Villagers eat and drink at meals, rest drops through
 * the work shift and comes back asleep, company is found at home in the
 * evening, and mood follows.
 */
import { describe, it, expect } from 'vitest';
import { init, tick, fastForward } from '../../src/worker/index.js';
import { villagerAgent } from '../../src/worker/agent-detail.js';
import { ww } from '../../src/worker/state.js';
import { dayHours } from '../../src/sim/climate.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';

type Bars = Record<string, number>;

function needsOf(id: number): Bars | null {
  const a = villagerAgent(id);
  if (!a?.needs) return null;
  return Object.fromEntries(a.needs.map((n) => [n.id, n.value]));
}

/** Bring the seed-42 town to `tickCount`. The tests below only read it and ask
 *  for later and later dates, so they share one run; a test run on its own (or
 *  out of order) starts a fresh town. */
let town: typeof ww.settlement = null;
function townAt(tickCount: number): void {
  if (town === null || town !== ww.settlement || town.getTickCount() > tickCount) {
    init(42);
    town = ww.settlement;
  }
  fastForward(tickCount);
}

/** Tick until the clock reads `minute` (0..1439) of the day. */
function tickTo(minute: number): void {
  const clock = (): number => ww.settlement!.getState().timeOfDay as number;
  let guard = TICKS_PER_DAY + 1;
  while (clock() !== minute && guard-- > 0) tick();
  expect(clock()).toBe(minute);
}

function livingIds(): number[] {
  return ww
    .settlement!.getGenealogyRecords()
    .filter((r) => !r.dead)
    .map((r) => r.id);
}

describe('villager needs over a day (seed 42)', () => {
  it('rest drops through the work shift and recovers asleep; meals move hunger and thirst', () => {
    townAt(TICKS_PER_DAY * 20);

    tickTo(dayHours(20).dawn); // before the first drink, after a night's sleep
    const dawn = new Map(livingIds().map((id) => [id, needsOf(id)!]));
    tickTo(18 * 60); // end of the work shift, before supper
    const dusk = new Map(livingIds().map((id) => [id, needsOf(id)!]));
    tickTo(5 * 60); // next morning, still asleep
    const night = new Map(livingIds().map((id) => [id, needsOf(id)!]));

    const awakeByDay = [...dusk.keys()].filter((id) => dawn.has(id) && night.has(id));
    expect(awakeByDay.length).toBeGreaterThanOrEqual(8);
    for (const id of awakeByDay) {
      // A day on their feet tires them; the night in bed restores it.
      expect(dusk.get(id)!.rest).toBeLessThan(dawn.get(id)!.rest - 0.1);
      expect(night.get(id)!.rest).toBeGreaterThan(dusk.get(id)!.rest + 0.1);
      // Nobody eats or drinks in their sleep: by dawn they are hungry and
      // thirsty, though nowhere near the point where they would go looking.
      expect(dawn.get(id)!.hunger).toBeLessThan(0.95);
      expect(dawn.get(id)!.thirst).toBeLessThan(0.95);
      expect(dawn.get(id)!.hunger).toBeGreaterThan(0.6);
      expect(dawn.get(id)!.thirst).toBeGreaterThan(0.6);
      // Asleep at home with the family: company is back by the small hours.
      expect(night.get(id)!.social).toBeGreaterThan(dusk.get(id)!.social);
    }
  }, 120_000);

  // Cost: a settled seed-42 year is 10-40 s of CPU, and this file runs in
  // test-fast, which has a 600 s wall-clock cap. This test used to run 24 months
  // and pass if any month showed the spread. Measured month by month (seed 42),
  // only months 1-3 ever did (below 90%: 6, 4, 2; spread 0.143). From month 4,
  // when the town moves into houses, every villager reads the same mood (spread
  // <= 0.033, none below 90%), so the other 21 months cost ~90 s and could not
  // make it pass or fail. Every month sampled here must now show the spread
  // (before, any one month was enough).
  it('mood differs between villagers and is below 100% for some, every month of the first season', () => {
    const ticksPerMonth = TICKS_PER_YEAR / 12;
    for (let month = 1; month <= 3; month++) {
      townAt(month * ticksPerMonth);
      // Noon, mid-shift: a sample at the hour the inspector is usually read.
      tickTo(12 * 60);
      const moods = livingIds()
        .map((id) => needsOf(id)?.mood)
        .filter((m): m is number => m !== undefined);
      expect(moods.length).toBeGreaterThan(0);
      const below = moods.filter((m) => m < 0.9).length;
      const spread = Math.max(...moods) - Math.min(...moods);
      expect(below, `month ${month}: villagers below 90% mood`).toBeGreaterThan(0);
      expect(spread, `month ${month}: mood spread`).toBeGreaterThan(0.05);
    }
  }, 120_000);

  // From month 4 the town lives in houses and keeps one daily routine, so the
  // felt needs are the same for everyone (seed 42 noon: 0.967 for all, spread
  // 0, months 4-24). Mood must still tell villagers apart by their own lot:
  // their home, their family, how well they know their trade. Sampled in
  // months 5-8 (the camp is struck by month 5), housed villagers only.
  it('mood differs between villagers once the town is housed', () => {
    const ticksPerMonth = TICKS_PER_YEAR / 12;
    for (let month = 5; month <= 8; month++) {
      townAt(month * ticksPerMonth);
      tickTo(12 * 60);
      const housed = livingIds()
        .map((id) => villagerAgent(id))
        .filter((a) => a?.needs != null && a.home != null && !a.home.startsWith('tent'));
      expect(housed.length, `month ${month}: housed villagers`).toBeGreaterThanOrEqual(6);
      const moods = housed.map((a) => a!.needs!.find((n) => n.id === 'mood')!.value);
      const spread = Math.max(...moods) - Math.min(...moods);
      expect(spread, `month ${month}: housed mood spread`).toBeGreaterThan(0.05);
      // Not one value for most of the town with a lone outlier.
      expect(new Set(moods.map((m) => m.toFixed(3))).size, `month ${month}: distinct moods`).toBeGreaterThanOrEqual(3);
    }
  }, 120_000);
});
