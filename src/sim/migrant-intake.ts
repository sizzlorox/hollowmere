/**
 * Whether the town takes in a migrant group, with the reasons logged in the
 * chronicle (BRIEF: the council accepts or refuses migrants, every decision
 * explained). Pure: the settlement's trade-and-migration system feeds it the
 * town's state once every other month and admits the group on `accept`.
 *
 * A group needs room (free beds for all of it), a food stock that feeds the
 * whole town, newcomers included, for `foodReserveDays`, and the year's intake
 * cap not reached. The stock test makes immigration follow prosperity: a town
 * short of food, or in a famine, stops taking people in. A world founded with
 * no settlers has no town to join and stays wild (BRIEF M1); a town that died
 * out can be resettled.
 *
 * A small town (under `smallTownPopulation`) may take `smallTownGroupsPerYear`
 * groups a year instead. Its founders' couples share 4-bed homes, so few can
 * have children until more houses stand, and births alone left seed 42 at 13
 * people in month 17 (docs/devlog/46-early-growth.md). A bigger town keeps the
 * normal cap.
 */

export interface MigrantIntakeTuning {
  readonly groupSize: number;
  readonly groupsPerYear: number;
  readonly foodReserveDays: number;
  /** Below this population the town takes `smallTownGroupsPerYear` groups a year. Omitted: no small-town rule. */
  readonly smallTownPopulation?: number;
  readonly smallTownGroupsPerYear?: number;
}

export interface MigrantIntakeTown {
  /** Someone has lived here: false only in a world founded with no settlers. */
  readonly everSettled: boolean;
  readonly population: number;
  readonly housingCapacity: number;
  readonly food: number;
  readonly foodPerPersonPerDay: number;
  /** Groups already admitted this calendar year. */
  readonly admittedThisYear: number;
}

export interface MigrantIntakeVerdict {
  readonly accept: boolean;
  readonly reasons: string[];
}

export function migrantIntake(town: MigrantIntakeTown, tuning: MigrantIntakeTuning): MigrantIntakeVerdict {
  if (!town.everSettled) return { accept: false, reasons: ['no one has settled here yet'] };
  const { groupSize, foodReserveDays, smallTownPopulation } = tuning;
  const small = smallTownPopulation !== undefined && town.population < smallTownPopulation;
  const cap = small ? Math.max(tuning.groupsPerYear, tuning.smallTownGroupsPerYear ?? 0) : tuning.groupsPerYear;
  if (town.admittedThisYear >= cap) {
    const which = small ? ` for a town under ${smallTownPopulation}` : '';
    return { accept: false, reasons: [`annual migrant intake cap of ${cap} group(s)${which} reached`] };
  }
  const freeHousing = town.housingCapacity - town.population;
  if (freeHousing < groupSize) {
    return { accept: false, reasons: [`only ${Math.max(0, freeHousing)} free home(s) for ${groupSize} newcomer(s)`] };
  }
  const reasons = [`${freeHousing} free home(s) for ${groupSize} newcomer(s)`];
  if (small && town.admittedThisYear >= tuning.groupsPerYear) {
    // An extra group must not take the beds the town's own couples need for
    // children (a mother conceives only with a free slot at home).
    if (freeHousing < 2 * groupSize) {
      return {
        accept: false,
        reasons: [
          `only ${freeHousing} free home(s) for ${groupSize} newcomer(s) and ${groupSize} left free for births in a small town`,
        ],
      };
    }
    reasons.push(`small town of ${town.population} (under ${smallTownPopulation}) takes up to ${cap} group(s) a year`);
  }
  const mouths = town.population + groupSize;
  const reserve = mouths * town.foodPerPersonPerDay * foodReserveDays;
  if (town.food < reserve) {
    reasons.push(
      `food stock ${Math.floor(town.food)} kg below the ${Math.floor(reserve)} kg that feeds ${mouths} people ${foodReserveDays} days`,
    );
    return { accept: false, reasons };
  }
  reasons.push(`food stock ${Math.floor(town.food)} kg feeds ${mouths} people ${foodReserveDays} days`);
  return { accept: true, reasons };
}
