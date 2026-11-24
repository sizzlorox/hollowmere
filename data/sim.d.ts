export interface SimCalendar {
  ticksPerDay: number;
  daysPerMonth: number;
  monthsPerYear: number;
}

declare const simData: {
  calendar: SimCalendar;
  seasons: string[];
  settlement: {
    startingPopulation: number;
    startingFood: number;
    foodPerPersonPerDay: number;
    harvestFoodPerPerson: number;
    birthChancePerTick: number;
    deathChancePerTick: number;
    winterDeathChancePerTick: number;
  };
};
export default simData;
