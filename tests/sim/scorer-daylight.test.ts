/** The scorer's working day follows the season's daylight (BRIEF: day length varies by season). */
import { describe, expect, it } from 'vitest';
import { dayHours } from '../../src/sim/climate.js';
import { KNOCK_OFF_SPREAD, knocksOff } from '../../src/sim/jobs.js';
import { dayPart, pickMotive, scoreMotives, type Motive, type ScoreContext } from '../../src/sim/scorer.js';

const MIDSUMMER = 90;
const MIDWINTER = 270;

const rest: Motive = {
  id: 'rest',
  type: 'personal',
  need: 'rest',
  basePriority: 0.1,
  facts: {},
  isSatisfied: () => false,
};
const work: Motive = { id: 'work', type: 'duty', basePriority: 0.5, facts: {}, isSatisfied: () => false };

function at(dayOfYear: number, timeOfDay: number): ScoreContext {
  return {
    needs: { rest: 1, social: 1 },
    traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
    timeOfDay,
    dayOfYear,
    season: Math.floor(dayOfYear / 90),
    temperature: 18,
    weather: 'clear',
    jobDuty: null,
    familyObligations: [],
    knownFacts: {},
  };
}

describe('scorer: summer against winter days', () => {
  const reasons = (day: number, minute: number, id: string): readonly string[] =>
    scoreMotives(at(day, minute), [rest, work]).find((m) => m.motive.id === id)!.reasons;

  it('at 17:00 work is a duty in summer daylight, not two hours after the winter sunset', () => {
    expect(dayPart(MIDSUMMER, 17 * 60)).toBe('work');
    expect(dayPart(MIDWINTER, 17 * 60)).toBe('evening');
    expect(reasons(MIDSUMMER, 17 * 60, 'work')).toContain('day duty');
    expect(reasons(MIDWINTER, 17 * 60, 'work')).not.toContain('day duty');
  });

  it('at 06:00 the town is up in summer and in bed in winter', () => {
    expect(pickMotive(at(MIDSUMMER, 6 * 60), [rest, work])?.id).toBe('work');
    expect(pickMotive(at(MIDWINTER, 6 * 60), [rest, work])?.id).toBe('rest');
  });

  it('every day runs night, work, evening, night, turning at dawn, dusk and bedtime', () => {
    for (const day of [0, MIDSUMMER, 180, MIDWINTER, 359]) {
      const { dawn, dusk, bedtime } = dayHours(day);
      const minutes = [0, dawn - 1, dawn, dusk - 1, dusk, bedtime - 1, bedtime, 24 * 60 - 1];
      expect(
        minutes.map((minute) => dayPart(day, minute)),
        `day ${day}`,
      ).toEqual(['night', 'night', 'work', 'work', 'evening', 'evening', 'night', 'night']);
    }
  });
});

describe('knocking off at dusk', () => {
  it('each villager stops once a day, within the spread after dusk, and neighbours not together', () => {
    for (const day of [MIDSUMMER, MIDWINTER]) {
      const { dusk } = dayHours(day);
      const stops = Array.from({ length: 60 }, (_, id) =>
        Array.from({ length: 24 * 60 }, (__, minute) => minute).filter((minute) => knocksOff(day, minute, id)),
      );
      for (const [id, minutes] of stops.entries()) {
        expect(minutes, `villager ${id}`).toHaveLength(1);
        expect(minutes[0] - dusk).toBeGreaterThanOrEqual(0);
        expect(minutes[0] - dusk).toBeLessThan(KNOCK_OFF_SPREAD);
      }
      expect(new Set(stops.slice(0, 8).flat()).size).toBe(8);
    }
  });
});
