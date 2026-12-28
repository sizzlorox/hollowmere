import { describe, it, expect } from 'vitest';
import { migrantIntake, type MigrantIntakeTown } from '../../src/sim/migrant-intake.js';

const TUNING = { groupSize: 2, groupsPerYear: 2, foodReserveDays: 180 };
// 20 people with room for 24; 0.1 kg a day each: 22 mouths x 0.1 x 180 = 396 kg reserve.
const TOWN: MigrantIntakeTown = {
  everSettled: true,
  population: 20,
  housingCapacity: 24,
  food: 1000,
  foodPerPersonPerDay: 0.1,
  admittedThisYear: 0,
};

describe('migrantIntake', () => {
  it('admits a group with room and a stock that feeds the whole town through the reserve', () => {
    const v = migrantIntake(TOWN, TUNING);
    expect(v.accept).toBe(true);
    expect(v.reasons.join('; ')).toMatch(/4 free home/);
  });

  it('refuses when the stock feeds the newcomers but not the whole town', () => {
    // 395 kg feeds the 2 newcomers for years, but not 22 people for 180 days (396 kg).
    const v = migrantIntake({ ...TOWN, food: 395 }, TUNING);
    expect(v.accept).toBe(false);
    expect(v.reasons.join('; ')).toMatch(/below the 396 kg that feeds 22 people 180 days/);
    expect(migrantIntake({ ...TOWN, food: 397 }, TUNING).accept).toBe(true);
  });

  it('refuses without a free bed for every newcomer', () => {
    const v = migrantIntake({ ...TOWN, housingCapacity: 21 }, TUNING);
    expect(v.accept).toBe(false);
    expect(v.reasons).toEqual(['only 1 free home(s) for 2 newcomer(s)']);
  });

  it("refuses once the year's cap of groups is reached", () => {
    expect(migrantIntake({ ...TOWN, admittedThisYear: 1 }, TUNING).accept).toBe(true);
    const v = migrantIntake({ ...TOWN, admittedThisYear: 2 }, TUNING);
    expect(v.accept).toBe(false);
    expect(v.reasons).toEqual(['annual migrant intake cap of 2 group(s) reached']);
  });

  describe('a small town takes in more groups a year', () => {
    // Below 20 people the town may take 3 groups a year, at 20 or more only 1.
    const EARLY = {
      groupSize: 2,
      groupsPerYear: 1,
      foodReserveDays: 180,
      smallTownPopulation: 20,
      smallTownGroupsPerYear: 3,
    };

    it('admits a further group below the small-town population once the normal cap is used', () => {
      const v = migrantIntake({ ...TOWN, population: 19, admittedThisYear: 2 }, EARLY);
      expect(v.accept).toBe(true);
      expect(v.reasons.join('; ')).toMatch(/small town of 19 \(under 20\) takes up to 3 group\(s\) a year/);
    });

    it('refuses at the small-town cap', () => {
      const v = migrantIntake({ ...TOWN, population: 19, admittedThisYear: 3 }, EARLY);
      expect(v.accept).toBe(false);
      expect(v.reasons).toEqual(['annual migrant intake cap of 3 group(s) for a town under 20 reached']);
    });

    it('falls back to the normal cap from the small-town population on', () => {
      const v = migrantIntake({ ...TOWN, population: 20, admittedThisYear: 1 }, EARLY);
      expect(v.accept).toBe(false);
      expect(v.reasons).toEqual(['annual migrant intake cap of 1 group(s) reached']);
    });

    it("admits an extra group only if it leaves beds free for the town's own children", () => {
      // The first group may take the last 2 beds, as before.
      expect(migrantIntake({ ...TOWN, population: 10, housingCapacity: 12, admittedThisYear: 0 }, EARLY).accept).toBe(
        true,
      );
      // An extra group needs 2 beds for itself and 2 left over.
      const v = migrantIntake({ ...TOWN, population: 10, housingCapacity: 13, admittedThisYear: 1 }, EARLY);
      expect(v.accept).toBe(false);
      expect(v.reasons).toEqual(['only 3 free home(s) for 2 newcomer(s) and 2 left free for births in a small town']);
      expect(migrantIntake({ ...TOWN, population: 10, housingCapacity: 14, admittedThisYear: 1 }, EARLY).accept).toBe(
        true,
      );
    });

    it('sends nobody to a never-settled world, though its population is under the small-town limit', () => {
      const v = migrantIntake({ ...TOWN, population: 0, everSettled: false }, EARLY);
      expect(v.accept).toBe(false);
      expect(v.reasons).toEqual(['no one has settled here yet']);
    });

    it('still needs room and food in a small town', () => {
      expect(migrantIntake({ ...TOWN, population: 10, housingCapacity: 11, admittedThisYear: 1 }, EARLY).accept).toBe(
        false,
      );
      // 12 mouths x 0.1 x 180 = 216 kg
      expect(migrantIntake({ ...TOWN, population: 10, food: 215, admittedThisYear: 1 }, EARLY).accept).toBe(false);
      expect(migrantIntake({ ...TOWN, population: 10, food: 217, admittedThisYear: 1 }, EARLY).accept).toBe(true);
    });
  });

  it('sends nobody to a place no one ever settled, but still resettles a town that died out', () => {
    const empty = { ...TOWN, population: 0 };
    const v = migrantIntake({ ...empty, everSettled: false }, TUNING);
    expect(v.accept).toBe(false);
    expect(v.reasons).toEqual(['no one has settled here yet']);
    expect(migrantIntake(empty, TUNING).accept).toBe(true);
  });

  it('always gives a reason', () => {
    for (const town of [
      TOWN,
      { ...TOWN, food: 0 },
      { ...TOWN, housingCapacity: 0 },
      { ...TOWN, admittedThisYear: 9 },
    ]) {
      expect(migrantIntake(town, TUNING).reasons.length).toBeGreaterThan(0);
    }
  });
});
