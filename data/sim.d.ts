// Hand-written typings for ./sim.json: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
// src/sim/config.ts and src/sim/climate.ts import these interfaces; keep them in step with sim.json.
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

/** How the working day follows the sun (src/sim/climate.ts dayHours). Work
 *  ends at sunset; it can start no earlier than `earliestStartHour`. */
export interface SimDayRhythm {
  /** Work starts this long before sunrise, at first light. */
  startBeforeSunriseMinutes: number;
  /** Nobody gets up before this hour, however early the summer sun. */
  earliestStartHour: number;
  /** Villagers stop work one by one over this long after sunset. */
  knockOffSpreadMinutes: number;
  /** The evening at home, from sunset to bedtime, within the two hours below. */
  eveningMinutes: number;
  earliestBedHour: number;
  latestBedHour: number;
}

export interface SimAnimalIndividual {
  /** Movement steps per game day. */
  stepsPerDay: number;
  /** Max Chebyshev distance (tiles) an animal roams from its home territory. */
  wanderRadius: number[];
  /** Max tiles moved per step on each axis. */
  speedTilesPerStep: number[];
  /** Animals per herd/pack when the world is first populated. */
  herdSize: number[];
  /** Max Chebyshev distance (tiles) a newborn appears from its parent. */
  spawnRadius: number;
  /** A herbivore within this many tiles of a wolf flees. */
  fleeRadius: number;
  /** Age (days) from which an animal can parent young. */
  matureAgeDays: number[];
  /** Hunger (0..1) gained each step. */
  hungerPerStep: number[];
  /** Hunger (0..1) lost each step spent feeding on a food tile (wolves feed by predation). */
  feedPerStep: number[];
  /** Hunger above which an animal stops wandering to feed. */
  feedThreshold: number;
  /** Hunger above which an animal migrates: its home territory shifts. */
  migrateHunger: number;
  /** Season (0..3) in which mature animals show the breed state. */
  breedSeason: number;
}

export interface SimEcology {
  tree: {
    maxForestDensity: number;
    growChancePerDay: number;
    seedChancePerMatureTreePerDay: number;
    seedMaxDistance: number;
    competeDeathChance: number;
    /** A tree may die of crowding when more than this many trees (itself included) stand within seedMaxDistance. */
    crowdingNeighbours: number;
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
    /** Individual animals (src/sim/animals.ts). Per-species arrays are [rabbit, deer, boar, wolf]. */
    individual: SimAnimalIndividual;
  };
  fish: {
    growthRate: number;
    carryingCapacity: number;
    winterDepletion: number;
  };
}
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
  /** While asleep: a midsummer night of six hours must outweigh the day awake. */
  restRestorePerDay: number;
  /** In company: the eight hours a family has together at midsummer must
   *  outweigh the day apart. */
  socialRestorePerDay: number;
  thirstRestorePerDay: number;
  hungerRestorePerDay: number;
  /** Hours of the day (0..23) a villager eats: each meal lasts the hour, and
   *  hungerRestorePerDay is the rate while eating. */
  mealHours: number[];
  /** Hours of the day (0..23) water is brought to whoever cannot walk to it
   *  (src/sim/systems/well.ts). Everyone drinks at thirstRestorePerDay. */
  drinkHours: number[];
  warmth: {
    comfortTemperature: number;
    coldDecayPerDegreePerDay: number;
    shelterBonusTemperature: number;
    firewoodBonusTemperature: number;
    clothingProtection: number;
    /** Warmth regained a day out of the cold with no fire, and by a fire. */
    recoveryPerDay: number;
    hearthRecoveryPerDay: number;
  };
  food: {
    groups: string[];
    /** Edible item id -> its food group. */
    groupOf: Record<string, string>;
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
  /** The traits of one who came from elsewhere lie between these (0..1). */
  traitMin: number;
  traitMax: number;
  /** A child's traits lie at most this far from the middle between its parents'. */
  traitDrift: number;
}
export interface SimPathfinding {
  clusterSize: number;
  budgetPerTick: number;
  workingAgeYears: number;
  terrainCost: Record<string, number>;
}

export interface SimItemType {
  id: string;
  weightKg: number;
  category: 'food' | 'fuel' | 'material' | 'tool' | 'clothing';
  /** Whether the item degrades with use (tools, clothing) rather than spoiling. */
  wearsOut: boolean;
  /** Ticks of use before a wearable unit is consumed (0 = not wearable). */
  durabilityTicks: number;
  spoilagePerDay: number[];
  coldStorageMultiplier: number;
  calories: number;
  edible: boolean;
  /** The town keeps all of it for itself: it is never bartered away. */
  neverBartered?: true;
}

export interface SimStorageType {
  capacityKg: number;
  coldStorage: boolean;
}
/** What goes into the storehouses and cellars, and when the council orders one. */
export interface SimStoreKeeping {
  /** Goods the weather does not hurt: they stay out in the yard until it is full. */
  yardGoods: string[];
  /** Share of the yard's capacity above which its goods go to a storehouse too. */
  yardFullShare: number;
  /** Nobody is sent with a load lighter than this. */
  minLoadKg: number;
  /** Largest share of the town hauling goods to the stores at once. */
  haulerShare: number;
  /** The council orders a storehouse when the stock it expects fills this share of the room. */
  nearlyFullShare: number;
  /** From this share on, now, the order comes before every workshop. */
  fullShare: number;
  /** People from which the council thinks of a cellar. */
  cellarMinPopulation: number;
  /** It orders one that would save this share of what the town eats. */
  cellarSavesShare: number;
}
export interface SimBuildingType {
  id: string;
  category: string;
  materials: Record<string, number>;
  labourTicks: number;
  /** Condition (0..1) an active building loses per game day in clear weather. */
  conditionDecayPerDay: number;
  /** The council never sites it on a road (crops are not sown on one). */
  keepsOffRoads?: boolean;
  /** People walk over it; they walk round every other building. */
  openGround?: boolean;
  /** Firewood its hearth burns, as a share of a wooden house's (1 when absent). */
  firewoodShare?: number;
  /** The town builds it out of its own store: no order without the materials
   *  there. The rest are supplied from outside the economy (when absent). */
  paidFromStore?: boolean;
  footprint: { dx: number; dy: number }[];
}
/** The council's elders, and how far their personality (0..1) bends it. */
export interface SimElders {
  /** How many sit on the council. */
  seats: number;
  /** A trait or personality this far from 0.5 is a leaning. */
  leaningFrom: number;
  /** Severity a problem gains or loses per unit of personality from 0.5. */
  rankLean: number;
  /** What the housing occupancy threshold loses per unit of expansionism above 0.5. */
  housingLean: number;
  /** Share the wanted stock gains per unit of caution above 0.5. */
  reserveLean: number;
}
export interface SimCouncil {
  forecastHorizonMonths: number;
  /** Planning budget the council earns over a month, a little every day. */
  planningBudgetPerMonth: number;
  /** Most planning budget the council can hold unspent; what it starts with. */
  planningReserve: number;
  /** The council meets at least this often. */
  meetingIntervalDays: number;
  /** Share of the adults (0..1) the town can spare as builders, one per open site. */
  builderShare: number;
  /** The council orders no more of a workshop type while this many are unfinished. */
  maxUnfinishedPerType: number;
  /** Most of the planning budget in hand (0..1) a meeting spends on repairs, before new projects. */
  repairBudgetShare: number;
  elders: SimElders;
  projectCost: Record<string, number>;
  foodShortfallRiskThreshold: number;
  housingOccupancyThreshold: number;
  safetyMarginMultiplier: number;
  /** Fields are planned for food consumption times this, for rot and bad harvests. */
  foodFieldMargin: number;
}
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
  /** Chance a fertile, married, housed woman who is not nursing conceives, rolled once a day. */
  conceptionChancePerDay: number;
  /** A mother with a living child younger than this is nursing and does not conceive. */
  nursingYears: number;
  gestationTicks: number;
  /** Days of food in store at which conception reaches its full daily chance; less store, fewer births. */
  fullFertilityFoodDays: number;
  infantDeathChancePerTick: number;
  /**
   * Yearly chance of dying of old age before `maxAgeYears`, by age band: a band
   * runs from `fromYears` to the next band's start. Nobody younger than the
   * first band dies of age.
   */
  oldAgeDeathByAge: Array<{ fromYears: number; perYear: number }>;
  griefInitialIntensity: number;
  griefDecayPerYear: number;
  /**
   * Relative chance of being the one who dies of an exposure death (starvation,
   * cold), by age band: a band runs from `fromYears` to the next band's start.
   * The first band starts at 0. Famines kill the old and the very young first.
   */
  exposureFrailtyByAge: Array<{ fromYears: number; weight: number }>;
}
export interface SimRecipe {
  outputId: string;
  outputQuantity: number;
  inputs: Record<string, number>;
  building: string;
  ticksPerBatch: number;
  season: number | null;
  requiresTool: boolean;
  /** A step towards a comfort (ale): the council orders it after everything the town lives on. */
  comfort?: boolean;
  /** Units of each input per villager the workshop leaves in the store for other uses. */
  keepInputPerPerson?: number;
  /** Most months of demand kept made up: flour rots sooner than the grain it is ground from. */
  stockMonths?: number;
}

/** Drinking and bucket lines (src/sim/systems/well.ts). */
export interface SimWater {
  /** By day a villager sets out to drink at or below this thirst (0..1)... */
  drinkBelow: number;
  /** ...and when the water is more than this many steps away waits longer:
   *  `waitPerTile` lower for each step more, never below `drinkBelowFar`. */
  nearTiles: number;
  waitPerTile: number;
  drinkBelowFar: number;
  /** At or below this thirst it goes at any hour, before everything else. */
  urgentBelow: number;
  /** Thirst at which it has drunk its fill. */
  fullAt: number;
  /** Younger ones are brought their water. */
  minAgeYears: number;
  /** Most people in one bucket line. */
  bucketLineSize: number;
}

/** The tavern's evenings (src/sim/tavern.ts). */
export interface SimTavern {
  /** The council orders a tavern once the town has this many people. */
  minPopulation: number;
  /** Game hours it opens and closes. */
  openHour: number;
  closeHour: number;
  /** Guests are at least this old. */
  minAgeYears: number;
  /** Each guest comes every this many days. */
  everyDays: number;
  /** Ale one guest drinks in an evening. */
  alePerVisit: number;
  /** Ale the council and the brewhouse plan for, once a tavern stands, up to what its places can drink. */
  alePerPersonPerMonth: number;
  /** Mood event intensity (-1..1) of an evening with ale. */
  moodIntensity: number;
}

export interface SimEconomy {
  recipes: SimRecipe[];
  consumptionPerPersonPerDay: { foodCalories: number; firewoodKg: number };
  /** Goods each person uses up per month (item id → units). */
  wearPerPersonPerMonth: Record<string, number>;
  /** Prepared foods each person would eat per month if stocked: the demand the council forecasts. */
  foodDemandPerPersonPerMonth: Record<string, number>;
  /** Raw inputs gathered while the workshop that uses them stands, up to a stock cap. */
  naturalSources: Record<string, { building: string; stockCap: number }>;
  /** Workshops idle once their output stock covers `targetMonths` of demand (at least `minUnits`).
   *  Below the share `staffBelow` of that a workshop with its inputs in store gets a worker first.
   *  A good that rots is stocked no further ahead than `shareOfKeeping` of the time it keeps:
   *  about that share of the demand rots on top of it. */
  workshopStock: { targetMonths: number; minUnits: number; staffBelow: number; shareOfKeeping: number };
  toolRequirementMultiplier: number;
  /** Fraction of the settlement's food pool that rots per day, by season (4 entries):
   *  the pool's sink besides eating, so a glut cannot pile up forever. */
  foodPoolSpoilagePerDay: number[];
  /** Multiplier on that loss for the food that lies in a cellar (cold storage). */
  foodPoolCellarMultiplier: number;
}

/** Loggers fell real trees (systems/logging.ts). */
export interface SimLogging {
  /** Steps on foot from the hut (or the camp's yard) a logger goes for a tree. */
  treeReach: number;
  /** Game minutes of chopping that bring a tree down. */
  ticksPerTree: number;
  /** Logs one tree gives: a full load, carried off at once. */
  logsPerTree: number;
  /** No more trees are felled while the town store holds this many logs. */
  stockCap: number;
  /** With fewer logs than this in store, each hut gets a logger before the
   *  fields get their farmers. */
  staffBelow: number;
}

/** Fishers and foragers (systems/gathering.ts, council-gathering.ts). */
export interface SimGathering {
  /** Steps on foot from the camp within which a hut is ordered. */
  siteReach: number;
  /** Steps from the hut its workers go for ground to work. */
  groundReach: number;
  /** Tiles to work from that must lie within groundReach of a new hut. */
  minStands: number;
  /** People before a hut is ordered for a more varied table alone. */
  minPopulation: number;
  /** Largest part of a meal that is fresh fish and wild food (0..1). */
  freshShare: number;
  /** Units a load must give before a hut whose ground ran out is worked again. */
  resumeUnits: number;
  /** Share of a full tile of wild food that grows back a day, winter apart. */
  regrowPerDay: number;
  /** Building type id -> how it is worked. */
  huts: Record<string, SimGatheringHut>;
}

/** The quarry and the stone houses (systems/stonework.ts, council-stone.ts). */
export interface SimStonework {
  /** Steps on foot from the camp within which a stone deposit is quarried. */
  siteReach: number;
  /** People before the council thinks of stone at all. */
  minPopulation: number;
  /** Stone in store at which the quarry rests. */
  stockCap: number;
  /** A wooden house is old enough to replace below this condition (0..1). */
  wornBelow: number;
  /** Seasons (0 spring .. 3 winter) in which a house may be taken down. */
  upgradeSeasons: number[];
}

export interface SimGatheringHut {
  /** What its workers are seen doing (renderer game-id WORK_ANIMATION). */
  work: string;
  /** Its ground, in words for the chronicle and the inspector. */
  ground: string;
  /** Fish, or baskets, of one load from full ground; less from thinner. */
  unitsPerLoad: number;
  /** Kilograms a full tile holds. */
  kgPerTile: number;
  /** Tiles round the worker (each way) a load comes out of. */
  castReach: number;
  /** Load size by season, 0..1. */
  seasonShare: number[];
}

export interface SimAgriculture {
  plantingWindow: Record<string, number[]>;
  growingDegreeDaysToMature: Record<string, number>;
  baseGDDPerDay: number;
  frostKillChance: number;
  /** Crop eaten as it is -> the largest share of a meal it makes up (0..1). */
  tableCrops: Record<string, number>;
  /** Largest share of the farmed fields under table crops; grain takes the rest. */
  tableFieldShare: number;
  soilDepletionPerHarvest: number;
  /** Fertility a field gains when it changes to another crop. */
  rotationRestore: number;
  fallowRestorePerYear: number;
  /** A fallow field is sown again in spring once its fertility reaches this. */
  replantFertility: number;
  /** Crop (kg) one field gives at each harvest at full fertility (scaled by fertility). */
  fieldYieldKg: number;
  harvestLabourPerField: number;
  /** Grain brought in, as a multiple of a year's draw by the mill, the maltster and the herd. */
  grainMargin: number;
  pestBlightChancePerYear: number;
  orchardYearsToMature: number;
  orchardFruitPerYear: number;
}

export interface SimLivestockSpecies {
  id: string;
  products: string[];
  breedChancePerSeason: number;
  fodderPerWinter: number;
  meatPerSlaughter: number;
  leatherPerSlaughter: number;
  /** product id -> units each animal yields per day (eggs go to driedFood). */
  yieldPerAnimalPerDay: Record<string, number>;
}

export interface SimLivestock {
  species: SimLivestockSpecies[];
  /** Each autumn every species is culled down to this breeding stock. */
  cullAbovePerSpecies: number;
  /** species id -> animals the settlers bring to the founding pasture. */
  startingHerd: Record<string, number>;
  diseaseChancePerYear: number;
  maxAnimalsPerPasture: number;
  /** Each summer every pasture is mown and the hay store topped up to this many kg
   *  per pasture. Winter fodder comes out of hay first, then grain. */
  hayPerPasturePerSummer: number;
}

/** Travelling traders (src/sim/trader.ts, src/sim/barter.ts). */
export interface SimTrader {
  /** Chance of a visit each month by season, for a town of full reputation. */
  arrivalChancePerMonth: Record<string, number>;
  /** Added to the chance (as a share of it) when a river leads to the town. */
  riverBonus: number;
  /** The same, once the town has laid roads. */
  roadBonus: number;
  /** Share of the chance that depends on the town's reputation (0..1). */
  reputationWeight: number;
  goods: string[];
  /** The council orders a trading post once the town has this many people. */
  minPopulation: number;
  /** Game hour a trader reaches the post, and how long they stay. */
  arriveHour: number;
  stayHours: number;
  /** Chance that a visit brings a sickness. */
  diseaseChance: number;
  /** Reputation change after a barter, and after a trip with nothing sold. */
  tradeReputation: number;
  wastedTripReputation: number;
  /** What a trader carries: `units` of it, which the town buys up to
   *  `wantPerPerson` a head in store (or `wantHead` animals of the species). */
  wares: {
    seeds: { item: string; units: number; wantPerPerson: number };
    livestock: { units: number; wantHead: number };
    rareTools: { item: string; units: number; wantPerPerson: number };
  };
  /** The town never offers the last `keepUnits` of a good, nor `keepMonths`
   *  of its use, nor more than `offerShare` of its stock in one barter. */
  keepUnits: number;
  keepMonths: number;
  offerShare: number;
  /** Food is offered only while the town has this many days of eating. */
  edibleReserveDays: number;
  /** Worth of one unit of each good or animal; goods not listed (milk, bread:
   *  they spoil on the road) are never bartered away. */
  values: Record<string, number>;
  /** Traders' names and home towns. */
  names: string[];
  homes: string[];
}

export interface SimMigrant {
  diseaseChance: number;
  skillBonus: number;
  /** Newcomers per migrant group (one man and one woman in turn). */
  groupSize: number;
  /** Most migrant groups the town admits in a year. */
  groupsPerYear: number;
  /** A group is admitted only if the food stock feeds the whole town, newcomers included, this many days. */
  foodReserveDays: number;
  /** Below this population the town may admit `smallTownGroupsPerYear` groups a year instead. */
  smallTownPopulation: number;
  /** Most migrant groups a town under `smallTownPopulation` admits in a year. */
  smallTownGroupsPerYear: number;
  /** A town that starved since its last harvest, with no more than this many people left and more dead than living, is abandoned: they leave. */
  abandonPopulation: number;
}
export interface SimDisasters {
  fire: {
    ignitionHearthPerDay: number;
    ignitionSmithyPerDay: number;
    ignitionLightningPerDay: number;
    ignitionDryWeatherPerDay: number;
    spreadBasePerDay: number;
    spreadWoodMultiplier: number;
    spreadStoneMultiplier: number;
    windSpreadMultiplier: number;
    burnDurationDays: number;
    bucketExtinguishChancePerDay: number;
    bucketRangeTiles: number;
  };
  disease: {
    arrivalBackgroundPerDay: number;
    arrivalMigrantPerYear: number;
    beta: number;
    gamma: number;
    malnutritionMultiplier: number;
    coldMultiplier: number;
    crowdingMultiplier: number;
    quarantineReduction: number;
    healerReduction: number;
    /** Chance each infected villager dies on a given day of illness. */
    caseFatalityPerDay: number;
    /** Case fatality rises by this share of itself per unit of malnutrition (0..1). */
    malnutritionFatalityMultiplier: number;
  };
  famine: {
    /** Famine starts when the food pool covers fewer than this many days of the
     *  town's eating (population × settlement.foodPerPersonPerDay). */
    reserveDays: number;
    /** Chance a year's harvest fails after a normal year (drought, wet summer, early frost). */
    failedHarvestChancePerYear: number;
    /** Chance a year's harvest fails right after a failed one: bad weather comes in spells. */
    failedHarvestSpellChance: number;
    /** Share of a normal harvest a failed year brings in: [min, max]. */
    failedHarvestYield: [number, number];
  };
  cold: {
    temperatureThresholdC: number;
    /** A forced cold snap (debug menu): how cold it gets, and for how many days. */
    snapTemperatureC: number;
    snapDays: number;
  };
  storm: {
    stormChancePerDay: number;
    buildingDamageChance: number;
    cropDamageChance: number;
    /** Share of the standing crop a storm of severity 1 flattens (scaled by severity). */
    cropLossFraction: number;
  };
  flood: {
    floodChancePerDay: number;
    riverOverflowRainMm: number;
    /** Share of the standing crop a flood of severity 1 drowns (scaled by severity). */
    cropLossFraction: number;
  };
  wolf: { attackChancePerDay: number; wolfPopThreshold: number };
  /** Blight strikes fields only while a crop stands (spring to autumn). */
  blight: {
    blightChancePerDay: number;
    /** Share of the standing crop a blight of severity 1 destroys (scaled by severity). */
    cropLossFraction: number;
  };
  livestock: { diseaseChancePerDay: number; herdLossFraction: number };
  accident: { accidentChancePerDay: number };
}

/** The brief's civic buildings (src/sim/civic.ts): when the council demands
 *  each, and what it does once it stands. */
export interface SimCivic {
  /** The council orders a town board once the town has this many people. */
  townBoardMinPopulation: number;
  /** The council orders a burial ground once this many villagers have died. */
  burialGroundMinDead: number;
  /** The council orders a school once the town has this many children. */
  schoolMinChildren: number;
  /** The council orders a chapel (gathering hall) once the town has this many people. */
  chapelMinPopulation: number;
  /** The council orders a bridge once the town has this many people and knows a crossing. */
  bridgeMinPopulation: number;
  /** Farthest (Manhattan tiles from the camp) a one-tile water crossing the board knows of. */
  bridgeMaxDistance: number;
  /** Movement cost of a standing bridge tile (a road is 0.75). */
  bridgeMoveCost: number;
  /** Children from this age (years) until adulthood attend a standing school. */
  schoolStartAgeYears: number;
  /** A standing chapel gathers the town every this many days. */
  gatheringIntervalDays: number;
  /** Mood event intensity (-1..1) of a gathering. */
  gatheringMoodIntensity: number;
  /** Mood lost by every villager while the town has dead and no burial ground. */
  missingBurialMoodPenalty: number;
}

/** How life events move villager mood (src/sim/mood.ts). Each effect fades
 *  linearly to nothing over its window. */
export interface SimMood {
  /** Mood drop for everyone per townsfolk death, fading over townGriefDays. */
  townGriefPerDeath: number;
  townGriefDays: number;
  /** Cap on the summed town-wide grief. */
  townGriefMax: number;
  /** Personal grief for a dead spouse, parent, child or sibling. */
  familyGrief: number;
  familyGriefDays: number;
  /** Mood lift for everyone per birth, fading over townJoyDays. */
  townJoyPerBirth: number;
  townJoyDays: number;
  townJoyMax: number;
  /** Personal joy of a parent or grandparent at a birth. */
  familyJoy: number;
  familyJoyDays: number;
  /** A villager's own lot, as a steady mood offset (mood.ts situationMood). */
  situation: SimMoodSituation;
}

export interface SimMoodSituation {
  /** By home: 'none' (homeless), 'tent', 'unfinished' (a house still being
   *  built) or a housing building type id. Unknown types count as 0. */
  home: Record<string, number>;
  /** Per housemate who is not kin (one family to a house is best), counting
   *  at most strangersMax. */
  perStranger: number;
  strangersMax: number;
  /** A living spouse under the same roof. */
  spouse: number;
  /** Per living child, up to childrenMax in all. */
  perChild: number;
  childrenMax: number;
  /** No living spouse, parent, child or sibling. */
  noKin: number;
  /** Times (skill at their job - 0.5): the skilled like their work, the
   *  unskilled struggle at it. No job, no effect (purpose covers idleness). */
  jobSkill: number;
  /** Per kind of food in store above foodVarietyNeutral (below it, a drop),
   *  counting at most foodVarietyMax kinds. */
  foodVarietyPerKind: number;
  foodVarietyNeutral: number;
  foodVarietyMax: number;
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
    /** Food at least this rich fills a meal by its weight; thinner food takes more of it (food-draw.ts). */
    mealCaloriesPerKg: number;
    farmYieldPerYear: number;
    /** Days of the town's eating farmers fill the food store to at harvest (economy.ts fieldsWanted). */
    foodStoreTargetDays: number;
    houseCapacity: number;
    birthChancePerTick: number;
    deathChancePerTick: number;
    winterDeathChancePerTick: number;
    birthMinFood: number;
    /** Mean days an unfed villager survives (foraging, seed corn); deaths per
     *  hungry day are unfed people / this (needs.ts starvationDeathsToday). */
    starvationGraceDays: number;
    /** Share of full meals at or above which a town rationing its store to the
     *  harvest starves nobody (needs.ts rationShare, starvingPersonDays). */
    rationSafeShare: number;
    /** A field needs hands to bring in (needs.ts harvestHands, fieldsBroughtIn). */
    harvestLabour: {
      /** Adult hands it takes to bring in one field. */
      workersPerField: number;
      /** A child's hands, as a share of an adult's. */
      childWorkShare: number;
      /** An elder's hands, as a share of an adult's. */
      elderWorkShare: number;
      /** A starving hand's work during a famine, as a share of a fed one's. */
      famineWorkShare: number;
    };
  };
  ecology: {
    tree: {
      stageCount: number;
      maxForestDensity: number;
      growChancePerDay: number;
      seedChancePerMatureTreePerDay: number;
      seedMaxDistance: number;
      competeDeathChance: number;
      crowdingNeighbours: number;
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
  /** How long the founders' campfire glows once nobody camps. */
  campfire: { emberHours: number };
  homeStock: { lowDays: number; targetDays: number };
  logging: SimLogging;
  gathering: SimGathering;
  stonework: SimStonework;
  items: SimItemType[];
  storage: Record<string, SimStorageType>;
  storeKeeping: SimStoreKeeping;
  buildings: SimBuildingType[];
  council: SimCouncil;
  villager: SimVillager;
  pathfinding: SimPathfinding;
  lifecycle: SimLifecycle;
  economy: SimEconomy;
  agriculture: SimAgriculture;
  livestock: SimLivestock;
  trader: SimTrader;
  migrant: SimMigrant;
  disasters: SimDisasters;
  mood: SimMood;
  water: SimWater;
  tavern: SimTavern;
};
export default simData;
