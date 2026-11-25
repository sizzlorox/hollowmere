export interface SimCalendar {
  ticksPerDay: number;
  daysPerMonth: number;
  monthsPerYear: number;
}

export interface SimClimate {
  temperatureAnnualMean: number;
  temperatureAnnualAmplitude: number;
  temperaturePeakDay: number;
  seasonTemperatureMin: number[];
  seasonTemperatureMax: number[];
  seasonPrecipitationChance: number[];
  growingDegreeBase: number;
  coldSnapProbability: number;
  coldSnapDrop: number;
  dayLengthBase: number;
  dayLengthAmplitude: number;
}

declare const simData: {
  calendar: SimCalendar;
  seasons: string[];
  climate: SimClimate;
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
