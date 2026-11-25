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
export interface SimEcology {
  tree: {
    maxForestDensity: number;
    growChancePerDay: number;
    seedChancePerMatureTreePerDay: number;
    seedMaxDistance: number;
    competeDeathChance: number;
    oldAgeDeathChance: number;
    winterDeathChance: number;
  };
  animal: {
    capBySpecies: number[];
    breedChancePerDay: number[];
    starveChancePerDay: number[];
    winterDeathRate: number[];
    predation: {
      wolfEatsRabbit: number;
      wolfEatsDeer: number;
      wolfEatsBoar: number;
    };
  };
  fish: {
    growthRate: number;
    carryingCapacity: number;
    winterDepletion: number;
  };
};
export interface SimNeeds {
  decayPerDay: {
    hunger: number;
    thirst: number;
    warmth: number;
    rest: number;
    social: number;
    safety: number;
    purpose: number;
    mood: number;
  };
  critical: {
    hunger: number;
    thirst: number;
    warmth: number;
    rest: number;
    social: number;
    safety: number;
    purpose: number;
    mood: number;
  };
  healthDamagePerDay: number;
  restRestorePerDay: number;
  thirstRestorePerDay: number;
  hungerRestorePerDay: number;
  warmth: {
    comfortTemperature: number;
    coldDecayPerDegreePerDay: number;
    shelterBonusTemperature: number;
    firewoodBonusTemperature: number;
    clothingProtection: number;
    recoveryPerDay: number;
  };
  food: {
    groups: string[];
    varietyDecayPerDay: number;
    varietyRestorePerDay: number;
    minVarietyForHealth: number;
  };
  death: {
    maxAgeYears: number;
  };
}

export interface SimVillager {
  weightLimitKg: number;
  startingAgeMinYears: number;
  startingAgeMaxYears: number;
}
export interface SimPathfinding {
  clusterSize: number;
  budgetPerTick: number;
  workingAgeYears: number;
  terrainCost: Record<string, number>;
};
export interface SimEconomy {
  consumption: {
    foodPerPersonPerDay: number;
    firewoodKgPerPersonPerDay: number[];
    toolReplacementsPerPersonPerYear: number;
    clothingReplacementsPerPersonPerYear: number;
    minClothingForWarmth: number;
  };
  workshops: Record<string, Record<string, number>>;
  gathering: {
    gamePerHunterPerYear: number;
    fishPerFisherPerYear: number;
    herbsPerForagerPerYear: number;
    wildFoodPerForagerPerYear: number;
    clayPerPitPerYear: number;
  };
  agriculture: {
    growingDegreeBase: number;
    plantingWindowStartMonth: number;
    plantingWindowEndMonth: number;
    harvestMonth: number;
    frostKillChance: number;
    soilDepletionPerCrop: number;
    fallowRestorePerYear: number;
    rotationRestorePerYear: number;
    minFertilityForYield: number;
    blightChancePerYear: number;
    pestChancePerYear: number;
    orchardYearsToMature: number;
    orchardFruitPerYear: number;
    grainGddTarget: number;
  };
  livestock: {
    breedChancePerYear: number;
    fodderPerAnimalPerWinterDay: number;
    woolPerSheepPerYear: number;
    milkPerCowPerYear: number;
    eggsPerChickenPerYear: number;
    slaughterMeatPerAnimal: number;
    hidePerAnimal: number;
    diseaseChancePerYear: number;
    maxPastureAnimals: number;
  };
  trade: {
    traderChancePerMonth: number[];
    reputationBonusPerMonth: number;
    traderGoods: string[];
  };
  migration: {
    askChancePerYear: number;
    groupSizeMin: number;
    groupSizeMax: number;
  };
  workshopUnlock: Record<string, number>;
};

export interface SimItemType {
  id: string;
  weightKg: number;
  category: 'food' | 'fuel' | 'material' | 'tool';
  spoilagePerDay: number[];
  coldStorageMultiplier: number;
  calories: number;
  edible: boolean;
}

export interface SimStorageType {
  capacityKg: number;
  coldStorage: boolean;
};
export interface SimBuildingType {
  id: string;
  category: string;
  materials: Record<string, number>;
  labourTicks: number;
  conditionDecayPerTick: number;
  footprint: { dx: number; dy: number }[];
};
export interface SimCouncil {
  forecastHorizonMonths: number;
  planningBudgetPerMonth: number;
  projectCost: Record<string, number>;
  foodShortfallRiskThreshold: number;
  housingOccupancyThreshold: number;
  safetyMarginMultiplier: number;
};
export interface SimLifecycle {
  maxAgeYears: number;
  infantMaxYears: number;
  childMaxYears: number;
  elderMinYears: number;
  marriageMinAgeYears: number;
  marriageMaxAgeDifferenceYears: number;
  marriageChancePerTick: number;
  pregnancyMinAgeYears: number;
  pregnancyMaxAgeYears: number;
  conceptionChancePerTick: number;
  gestationTicks: number;
  infantDeathChancePerTick: number;
  griefInitialIntensity: number;
  griefDecayPerYear: number;
}

declare const simData: {
  calendar: SimCalendar;
  seasons: string[];
  climate: SimClimate;
  settlement: {
    startingPopulation: number;
    startingFood: number;
    startingFarms: number;
    startingHouses: number;
    foodPerPersonPerDay: number;
    farmYieldPerYear: number;
    houseCapacity: number;
    birthChancePerTick: number;
    deathChancePerTick: number;
    winterDeathChancePerTick: number;
    birthMinFood: number;
    starvationGraceDays: number;
  };
  ecology: {
    tree: {
      stageCount: number;
      maxForestDensity: number;
      growChancePerDay: number;
      seedChancePerMatureTreePerDay: number;
      seedMaxDistance: number;
      competeDeathChance: number;
      oldAgeDeathChance: number;
      winterDeathChance: number;
    };
    animal: {
      capBySpecies: number[];
      breedChancePerDay: number[];
      starveChancePerDay: number[];
      winterDeathRate: number[];
      predation: {
        wolfEatsRabbit: number;
        wolfEatsDeer: number;
        wolfEatsBoar: number;
      };
    };
    fish: {
      growthRate: number;
      carryingCapacity: number;
      winterDepletion: number;
    };
  };
  needs: SimNeeds;
  items: SimItemType[];
  storage: Record<string, SimStorageType>;
  buildings: SimBuildingType[];
  council: SimCouncil;
  villager: SimVillager;
  pathfinding: SimPathfinding;
  lifecycle: SimLifecycle;
  economy: SimEconomy;
};
export default simData;
