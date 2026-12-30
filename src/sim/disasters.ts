/**
 * Disasters and recovery: fire, disease, famine, cold, storms, wildlife.
 *
 * Every disaster is emergent from simulation state:
 *  - fire ignites from hearths, smithies, lightning and dry weather; spreads by
 *    distance, materials and wind; bucket lines from wells extinguish it;
 *  - disease is an SIR model spread by contact in homes, workplaces and gathering
 *    places, worse with malnutrition, cold and crowding, arriving with traders and
 *    migrants, slowed by healers and quarantine;
 *  - famine, extreme cold, river floods, storms, wolf attacks, work accidents,
 *    crop blight and livestock disease all arise from climate, ecology and economy.
 *
 * Collapse is possible; a town that loses half its people can recover slowly, but
 * not always.
 *
 * The system owns transient disaster state (burning tiles, SIR compartments) and
 * is advanced one game day at a time via advanceDay(). It returns a list of
 * disaster events plus a list of effects the caller applies to the world
 * (building damage, population loss, animal loss, crop loss). Individual
 * disasters can also be forced via trigger() for scenario tests and the debug
 * menu.
 *
 * Deterministic: one seeded xoshiro128** stream; no Math.random, no Date.now,
 * no iteration-order dependence.
 */

import type { SimDisasters } from '../../data/sim.d.js';
import type { DeathCause } from './needs.js';
import { BucketReach } from './bucket-reach.js';
import { TICKS_PER_DAY } from './config.js';
import { Xoshiro128StarStar } from './rng.js';
import simData from '../../data/tuning.js';

/** Every kind of disaster there is. */
export const DISASTER_TYPES = [
  'fire',
  'disease',
  'famine',
  'cold',
  'storm',
  'flood',
  'wolf',
  'blight',
  'livestock',
  'accident',
] as const;

export type DisasterType = (typeof DISASTER_TYPES)[number];

export const isDisasterType = (value: unknown): value is DisasterType =>
  (DISASTER_TYPES as readonly unknown[]).includes(value);

export interface DisasterEvent {
  type: DisasterType;
  tick: number;
  dayOfYear: number;
  season: number;
  severity: number; // 0..1
  /** The tile it struck; null for a town-wide event (storm, wolves, famine…). */
  x: number | null;
  y: number | null;
  description: string;
}

export interface DisasterEffect {
  kind:
    | 'ignite'
    | 'extinguish'
    | 'burnBuilding'
    | 'damageBuilding'
    | 'floodBuilding'
    | 'infect'
    | 'recover'
    | 'kill'
    | 'foodLoss'
    | 'cropLoss'
    | 'animalLoss'
    | 'treeLoss';
  /** Cause attributed to this kill, when the effect kills villagers. */
  cause?: DeathCause;
  target: string; // human-readable description of what was affected
  x: number;
  y: number;
  amount: number; // magnitude of the effect (disaster-specific units)
}

export interface DisasterOutcome {
  events: DisasterEvent[];
  effects: DisasterEffect[];
  /** Tiles still burning after this day, tileIndex -> burnDaysLeft. Read-only view. */
  burning: ReadonlyMap<number, number>;
  /** Tiles burnt out this call (read-only). */
  burnt: ReadonlySet<number>;
}

interface DisasterTuning extends SimDisasters {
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
    caseFatalityPerDay: number;
    /** Case fatality rises by this share of itself per unit of malnutrition. */
    malnutritionFatalityMultiplier: number;
  };
  famine: SimDisasters['famine'];
  cold: SimDisasters['cold'];
  storm: SimDisasters['storm'];
  flood: SimDisasters['flood'];
  wolf: { attackChancePerDay: number; wolfPopThreshold: number };
  blight: SimDisasters['blight'];
  livestock: { diseaseChancePerDay: number; herdLossFraction: number };
  accident: { accidentChancePerDay: number };
}

const tuning = simData.disasters as unknown as DisasterTuning;

/** Deaths among `infected` villagers today at `caseFatalityPerDay` each. The
 *  fractional part of the expected deaths becomes one more death when `roll`
 *  (uniform in [0, 1)) falls below it, so small outbreaks kill on average too. */
export function diseaseDeathsToday(infected: number, caseFatalityPerDay: number, roll: number): number {
  const expected = Math.max(0, infected) * caseFatalityPerDay;
  const whole = Math.floor(expected);
  return whole + (roll < expected - whole ? 1 : 0);
}

/** A sick villager's daily chance of dying: the disease's case fatality, raised
 *  by malnutrition (0..1, needs.ts malnutritionShare). In a famine most of the
 *  dying is fever among the starving, and it does not stop at half rations. */
export function diseaseCaseFatalityPerDay(malnutrition: number): number {
  const m = Math.min(1, Math.max(0, malnutrition));
  return tuning.disease.caseFatalityPerDay * (1 + tuning.disease.malnutritionFatalityMultiplier * m);
}

/** The food pool below which a town of `population` is in famine: fewer than
 *  `famine.reserveDays` days of eating left. A store that feeds a hamlet for
 *  years is a few weeks for a town, so the line moves with the town's size. */
export function famineThresholdKg(population: number): number {
  return Math.max(0, population) * simData.settlement.foodPerPersonPerDay * tuning.famine.reserveDays;
}

/** Uniform [0, 1) from (seed, year), stateless so harvest weather needs no save state. */
function yearNoise(seed: number, year: number, salt: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(year + 1, 0xc2b2ae35) ^ Math.imul(salt, 0x27d4eb2f);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * The growing season's weather for one year of one world: the share of a normal
 * harvest the fields bring in. Most years give 0.9-1.1. A year fails (drought,
 * a wet summer, an early frost) at `failedHarvestChancePerYear`, or at the higher
 * `failedHarvestSpellChance` right after a failed year, because bad weather comes
 * in spells. A failed year brings in `failedHarvestYield` of normal. Pure in
 * (seed, year): replaying a save gives the same harvests.
 */
export function harvestWeather(seed: number, year: number): { factor: number; failed: boolean } {
  const f = tuning.famine;
  let failed = false;
  for (let y = 0; y <= year; y++) {
    failed = yearNoise(seed, y, 1) < (failed ? f.failedHarvestSpellChance : f.failedHarvestChancePerYear);
  }
  const u = yearNoise(seed, year, 2);
  const [lo, hi] = f.failedHarvestYield;
  return failed ? { factor: lo + (hi - lo) * u, failed } : { factor: 0.9 + 0.2 * u, failed };
}

const TICKS_PER_YEAR = 360;
/** Season index of winter: the harvest is in, no crop stands in the fields. */
const WINTER = 3;

// Cardinal + diagonal neighbour offsets.
const NEIGHBOURS = [
  { dx: 0, dy: -1 },
  { dx: 0, dy: 1 },
  { dx: -1, dy: 0 },
  { dx: 1, dy: 0 },
  { dx: -1, dy: -1 },
  { dx: -1, dy: 1 },
  { dx: 1, dy: -1 },
  { dx: 1, dy: 1 },
];

interface TileConfig {
  flammable: boolean;
  material: string;
  hasWell: boolean;
  hasBuilding: boolean;
}

/** What a river in flood would reach of the town. */
export interface FloodReach {
  /** The tile nearest the camp that goes under. */
  readonly x: number;
  readonly y: number;
  /** Share of the town's field ground that goes under, 0..1. */
  readonly fieldShare: number;
}

interface AdvanceInputs {
  tick: number;
  dayOfYear: number;
  season: number;
  temperature: number;
  precipitation: number;
  wind: { dx: number; dy: number };
  foodStockKg: number;
  population: number;
  herdSize: number;
  cropAcres: number;
  wolfPop: number;
  hasHealer: boolean;
  hasQuarantine: boolean;
  hasMigrant: boolean;
  /** Null while the town lies clear of any river. */
  flood: FloodReach | null;
  malnutrition: number; // 0..1
  crowding: number; // 0..1
}

/** The town a forced disaster strikes, as {@link Disasters.trigger} needs it. */
export interface StruckTown {
  readonly tick: number;
  readonly season: number;
  readonly population: number;
  readonly herdSize: number;
  readonly foodStockKg: number;
  readonly flood: FloodReach | null;
}

/** A `kill` effect of this amount is one certain death (the settlement scales
 *  kill amounts by 0.4 and rolls for the fraction). */
const ONE_DEATH = 2.5;

/** How readily a building material carries fire. */
function materialFactor(material: string): number {
  const m = material.toLowerCase();
  if (m === 'wood' || m === 'log' || m === 'plank' || m === 'thatch') {
    return tuning.fire.spreadWoodMultiplier;
  }
  if (m === 'stone' || m === 'brick' || m === 'iron') {
    return tuning.fire.spreadStoneMultiplier;
  }
  return 0.5;
}

/** Wind alignment with a spread direction: +1 downwind, -1 upwind. */
function windFactor(wind: { dx: number; dy: number }, ndx: number, ndy: number): number {
  const len = Math.hypot(wind.dx, wind.dy);
  if (len === 0) return 1;
  const wx = wind.dx / len;
  const wy = wind.dy / len;
  const dlen = Math.hypot(ndx, ndy);
  const alignment = (wx * ndx + wy * ndy) / dlen;
  return 1 + tuning.fire.windSpreadMultiplier * alignment;
}

export class Disasters {
  private readonly rng: Xoshiro128StarStar;
  private readonly seed: number;
  private readonly width: number;
  private readonly height: number;
  private readonly tiles = new Map<number, TileConfig>();
  private readonly flammableTiles = new Set<number>();
  readonly buckets = new BucketReach();
  // burning tile -> burnDaysLeft remaining.
  private readonly burning = new Map<number, number>();
  private readonly burnt = new Set<number>();
  /** Wind of the last advanced day; derived, not saved. */
  private todayWind = { dx: 0, dy: 0 };

  // SIR disease compartments (fractional counts, clamped >= 0).
  private susceptible = 0;
  private infected = 0;
  private recovered = 0;
  private diseaseActive = false;

  // Whether a given disaster is currently active (avoids repeat daily events).
  private famineActive = false;
  private coldActive = false;
  /** A forced cold snap: the air stays this cold until `untilTick`. */
  private coldSnap: { untilTick: number; temperatureC: number } | null = null;

  /** Date of the last advanced day, for events logged between days. */
  private today = { tick: 0, dayOfYear: 0, season: 0 };

  /** Share of this year's standing crop still unharmed by blight, storm and flood (1 = whole). */
  private standingCrop = 1;

  private readonly events: DisasterEvent[] = [];

  constructor(seed: number, width: number, height: number) {
    if (!Number.isFinite(seed) || seed < 0 || Math.floor(seed) !== seed) {
      throw new RangeError(`disasters: seed must be a finite non-negative integer, got ${seed}`);
    }
    if (!Number.isFinite(width) || width < 1 || !Number.isFinite(height) || height < 1) {
      throw new RangeError(`disasters: width and height must be positive integers`);
    }
    // Decorrelated stream: master seed offset so disaster draws differ from
    // ecology, climate, settlement, etc.
    this.rng = new Xoshiro128StarStar((seed * 95713341) | 0);
    this.seed = seed;
    this.width = width;
    this.height = height;
  }

  /** Bare ground everywhere, and no buckets. Fires already burning go on. */
  clearTiles(): void {
    this.tiles.clear();
    this.flammableTiles.clear();
    this.buckets.clear();
  }

  /** The grid coordinates of tile `index`. */
  private tileXY(index: number): { x: number; y: number } {
    return { x: index % this.width, y: Math.floor(index / this.width) };
  }

  /** Configure one tile's disaster-relevant properties. A tile never
   *  configured is bare ground. */
  configureTile(
    index: number,
    x: number,
    y: number,
    props: {
      flammable?: boolean;
      material?: string;
      hasWell?: boolean;
      hasBuilding?: boolean;
    } = {},
  ): void {
    if (index < 0 || index >= this.width * this.height) {
      throw new RangeError(`disasters: tile index ${index} out of bounds`);
    }
    this.tiles.set(index, {
      flammable: props.flammable ?? false,
      material: props.material ?? 'stone',
      hasWell: props.hasWell ?? false,
      hasBuilding: props.hasBuilding ?? false,
    });
    if (props.flammable) {
      this.flammableTiles.add(index);
    } else {
      this.flammableTiles.delete(index);
    }
    if (props.hasWell) this.buckets.set(x, y, 1);
    else this.buckets.delete(x, y);
  }

  /** Whether `index` is currently burning. */
  isBurning(index: number): boolean {
    return this.burning.has(index);
  }

  /** Every burning tile with its grid (x, y), in ignition order. Pure read. */
  burningTiles(): Array<{ index: number; x: number; y: number; burnDaysLeft: number }> {
    return Array.from(this.burning, ([index, burnDaysLeft]) => ({ index, ...this.tileXY(index), burnDaysLeft }));
  }

  /** Today's wind (grid tiles, the vector fire spreads along): from the last
   *  advanceDay; calm before the first day. Pure read. */
  get wind(): { dx: number; dy: number } {
    return { dx: this.todayWind.dx, dy: this.todayWind.dy };
  }

  /** Grid width in tiles (tile index = y * width + x). */
  get gridWidth(): number {
    return this.width;
  }

  /** Grid height in tiles. */
  get gridHeight(): number {
    return this.height;
  }

  /** The forced cold snap's air temperature at `tick`, or null when none is on. Pure read. */
  coldSnapC(tick: number): number | null {
    return this.coldSnap !== null && tick < this.coldSnap.untilTick ? this.coldSnap.temperatureC : null;
  }

  /** Whether `index` could catch fire now: it burns, and has not yet. */
  canIgnite(index: number): boolean {
    return this.flammableTiles.has(index) && !this.burning.has(index) && !this.burnt.has(index);
  }

  /** What burnt on `index` has been built up again, so it can burn again. */
  clearBurnt(index: number): void {
    this.burnt.delete(index);
  }

  /** Whether `index` has burnt out and cannot readily re-ignite. */
  isBurnt(index: number): boolean {
    return this.burnt.has(index);
  }

  /** Force-ignite a flammable tile (hearth spark, lightning, scenario test). */
  ignite(index: number, source: string): void {
    const cfg = this.tiles.get(index);
    if (!cfg || !cfg.flammable || this.burnt.has(index)) return;
    if (this.burning.has(index)) return;
    this.burning.set(index, tuning.fire.burnDurationDays);
    const severity = Math.min(1, 0.6 + 0.2 * this.rng.nextFloat());
    this.events.push({
      type: 'fire',
      ...this.today,
      severity,
      ...this.tileXY(index),
      description: `fire breaks out — ${source}`,
    });
  }

  /** Seed the disease with an initial infected count (trader/migrant arrival). */
  seedDisease(count: number): void {
    if (count <= 0) return;
    this.diseaseActive = true;
    this.infected += count;
    const severity = Math.min(1, count / 10);
    this.events.push({
      type: 'disease',
      ...this.today,
      severity,
      x: null,
      y: null,
      description: `disease arrives — ${count} infected`,
    });
  }

  /**
   * Force a disaster to begin now (scenario tests / debug menu). Logs one
   * event at (x, y) and returns the effects its natural counterpart has at
   * `severity`, for the caller to apply as it applies advanceDay's. Without a
   * `town` only what this system owns (fire, sickness, the crop) is struck.
   */
  trigger(
    type: DisasterType,
    options: { x?: number; y?: number; severity?: number; town?: StruckTown } = {},
  ): DisasterEffect[] {
    const { town } = options;
    const x = options.x ?? null;
    const y = options.y ?? null;
    const at = { x: x ?? 0, y: y ?? 0 };
    const severity = Math.min(1, Math.max(0, options.severity ?? 0.5));
    const effects: DisasterEffect[] = [];
    const log = (description: string): void => {
      this.events.push({ type, ...this.today, severity, x, y, description });
    };
    const kill = (amount: number, cause: DeathCause): void => {
      effects.push({ kind: 'kill', target: 'villager', ...at, amount, cause });
    };
    const loseAnimals = (share: number): void => {
      if (!town || town.herdSize <= 0) return;
      effects.push({ kind: 'animalLoss', target: 'herd', ...at, amount: Math.max(1, share * town.herdSize) });
    };
    const cropStands = town === undefined || town.season !== WINTER;

    switch (type) {
      case 'fire': {
        const index = x === null || y === null ? this.randomFlammableTile() : y * this.width + x;
        if (this.canIgnite(index)) {
          this.ignite(index, 'forced');
          this.igniteEffects(index, effects);
        } else {
          log('fire breaks out, but finds nothing to burn');
        }
        break;
      }
      case 'disease': {
        const cases = town
          ? Math.min(town.population - this.infected, Math.max(1, Math.round(severity * 0.4 * town.population)))
          : Math.max(1, Math.floor(severity * 10));
        this.infect(cases);
        log('disease arrives');
        break;
      }
      case 'famine': {
        // Stores gone to half the famine line: the town is short from today.
        const lost = town ? town.foodStockKg - famineThresholdKg(town.population) / 2 : 0;
        if (lost > 0) effects.push({ kind: 'foodLoss', target: 'store', ...at, amount: lost });
        this.famineActive = true;
        log('famine — food stocks exhausted');
        break;
      }
      case 'cold': {
        const { temperatureThresholdC, snapTemperatureC, snapDays } = tuning.cold;
        const day = Math.floor((town?.tick ?? this.today.tick) / TICKS_PER_DAY);
        this.coldSnap = { untilTick: (day + snapDays) * TICKS_PER_DAY, temperatureC: snapTemperatureC };
        this.coldActive = true;
        kill((temperatureThresholdC - snapTemperatureC) / 20, 'cold');
        log('extreme cold snap');
        break;
      }
      case 'storm':
        effects.push({ kind: 'damageBuilding', target: 'building', ...at, amount: severity });
        if (cropStands) this.damageCrop(severity * tuning.storm.cropLossFraction, effects);
        log('storm damages buildings and crops');
        break;
      case 'flood':
        if (town?.flood) this.floodTown(town.flood, severity, cropStands, effects);
        log('river floods the floodplain');
        break;
      case 'wolf':
        // The pack takes livestock; with none to take, it takes a villager.
        loseAnimals(severity);
        kill(town?.herdSize === 0 ? ONE_DEATH : severity * 0.25, 'wolf');
        log('wolf attack on the outskirts');
        break;
      case 'blight':
        // In winter it sits in the stubble and takes its share of the next crop.
        this.damageCrop(severity * tuning.blight.cropLossFraction, effects);
        log('crop blight in the fields');
        break;
      case 'livestock':
        loseAnimals(severity * tuning.livestock.herdLossFraction);
        log('livestock disease in the pasture');
        break;
      case 'accident':
        kill(ONE_DEATH, 'accident');
        log('work accident');
        break;
    }
    return effects;
  }

  /** `count` more people fall ill, out of those still susceptible once an
   *  outbreak is under way. */
  private infect(count: number): void {
    if (count <= 0) return;
    this.diseaseActive = true;
    this.infected += count;
    this.susceptible = Math.max(0, this.susceptible - count);
  }

  /** Report tile `index` catching fire, and the building on it if there is one. */
  private igniteEffects(index: number, effects: DisasterEffect[]): void {
    const at = this.tileXY(index);
    effects.push({ kind: 'ignite', target: 'tile', ...at, amount: 1 });
    if (this.tiles.get(index)?.hasBuilding)
      effects.push({ kind: 'burnBuilding', target: 'building', ...at, amount: 1 });
  }

  /** Advance the simulation by exactly one game day. Never skips a day. */
  advanceDay(weather: AdvanceInputs): DisasterOutcome {
    const { tick, dayOfYear, season } = weather;
    this.today = { tick, dayOfYear, season };
    const snapC = this.coldSnapC(tick);
    if (snapC === null) this.coldSnap = null;
    const inputs = snapC === null ? weather : { ...weather, temperature: Math.min(weather.temperature, snapC) };
    this.todayWind = { dx: inputs.wind.dx, dy: inputs.wind.dy };

    /** Log an event at tile `index`, or town-wide when index is null. */
    const stamp = (type: DisasterType, index: number | null, severity: number, description: string): void => {
      const at = index === null ? { x: null, y: null } : this.tileXY(index);
      this.events.push({
        type,
        tick,
        dayOfYear,
        season,
        severity,
        ...at,
        description,
      });
    };

    const effects: DisasterEffect[] = [];

    // --- 1. Natural ignition: hearths, smithies, lightning, dry weather ---
    this.naturalIgnition(inputs, effects);

    // --- 2. Fire spread, bucket-line extinguishing, burnout ---
    this.processFire(inputs, stamp, effects);

    // --- 3. Disease (SIR) ---
    this.processDisease(inputs, stamp, effects);

    // --- 4. Other natural disasters ---
    this.processFamine(inputs, stamp);
    this.processCold(inputs, stamp, effects);
    this.processStorm(inputs.season, stamp, effects);
    this.processFlood(inputs, stamp, effects);
    this.processWolf(inputs, stamp, effects);
    this.processBlight(inputs, stamp, effects);
    this.processLivestock(inputs, stamp, effects);
    this.processAccident(stamp, effects);

    const burning = new Map(this.burning);
    const burnt = new Set(this.burnt);
    const outcomeEvents = [...this.events];
    this.events.length = 0;
    return { events: outcomeEvents, effects, burning, burnt };
  }

  /** True from the day food fell below the famine line until it is back above it. */
  isFamine(): boolean {
    return this.famineActive;
  }

  /** The share of a normal crop standing in the fields in `year`: its weather
   *  ({@link harvestWeather}) less what blight, storms and floods destroyed. */
  cropShare(year: number): number {
    return harvestWeather(this.seed, year).factor * this.standingCrop;
  }

  /** The share of its usual wild food a meadow bears in `year`: the drought or
   *  frost that fails the harvest thins it as much. */
  wildFoodShare(year: number): number {
    const weather = harvestWeather(this.seed, year);
    return weather.failed ? weather.factor : 1;
  }

  /** Bring in `year`'s harvest: the share of a normal one, after the season's
   *  weather ({@link harvestWeather}) and the crop that blight, storms and
   *  floods destroyed in the field. The next crop starts whole. */
  harvest(year: number): { factor: number; failed: boolean; cropLeft: number } {
    const weather = harvestWeather(this.seed, year);
    const cropLeft = this.standingCrop;
    this.standingCrop = 1;
    return { factor: weather.factor * cropLeft, failed: weather.failed, cropLeft };
  }

  /** The share of a normal crop the town saw `year`'s weather leave it: 1 but
   *  after a failed year, the ups and downs of an ordinary one being no news. */
  harvestSeen(year: number): number {
    const { factor, failed } = harvestWeather(this.seed, year);
    return failed ? factor : 1;
  }

  /** Destroy `share` (0..1) of the standing crop and report it as a crop-loss effect. */
  private damageCrop(share: number, effects: DisasterEffect[]): void {
    const s = Math.min(1, Math.max(0, share));
    if (s <= 0) return;
    this.standingCrop *= 1 - s;
    effects.push({ kind: 'cropLoss', target: 'field', x: 0, y: 0, amount: s });
  }

  /** The river covers what it reaches: it wears the buildings and takes the crop there. */
  private floodTown(flood: FloodReach, severity: number, cropStands: boolean, effects: DisasterEffect[]): void {
    effects.push({ kind: 'floodBuilding', target: 'building', x: flood.x, y: flood.y, amount: severity * 0.5 });
    if (cropStands) this.damageCrop(severity * tuning.flood.cropLossFraction * flood.fieldShare, effects);
  }

  /** Take back the newest event (what trigger just logged), leaving older ones
   *  waiting for the next day's report. */
  takeLastEvent(): DisasterEvent | undefined {
    return this.events.pop();
  }

  /** Drain and return the events accumulated since the last call. */
  takeEvents(): DisasterEvent[] {
    const out = [...this.events];
    this.events.length = 0;
    return out;
  }

  /** Full serialisable state for save/load. */
  getState(): {
    rng: [number, number, number, number];
    burning: [number, number][];
    burnt: number[];
    /** Present while a forced cold snap is on. */
    coldSnap?: { untilTick: number; temperatureC: number };
    susceptible: number;
    infected: number;
    recovered: number;
    diseaseActive: boolean;
    famineActive: boolean;
    coldActive: boolean;
    standingCrop: number;
    /** Today's wind: smoke and fire drift along it until the next day. */
    wind: { dx: number; dy: number };
    /** Events since the last day closed (a trader's fever), reported at the next. */
    pending: DisasterEvent[];
  } {
    return {
      rng: this.rng.getState(),
      burning: [...this.burning.entries()],
      burnt: [...this.burnt.values()],
      ...(this.coldSnap ? { coldSnap: { ...this.coldSnap } } : {}),
      susceptible: this.susceptible,
      infected: this.infected,
      recovered: this.recovered,
      diseaseActive: this.diseaseActive,
      famineActive: this.famineActive,
      coldActive: this.coldActive,
      standingCrop: this.standingCrop,
      wind: { ...this.todayWind },
      pending: this.events.map((e) => ({ ...e })),
    };
  }

  /** Restore state produced by getState(). Rejects invalid state. */
  setState(state: {
    rng: [number, number, number, number];
    burning: [number, number][];
    burnt: number[];
    coldSnap?: { untilTick: number; temperatureC: number };
    susceptible: number;
    infected: number;
    recovered: number;
    diseaseActive: boolean;
    famineActive: boolean;
    coldActive: boolean;
    /** Absent in saves from before crop damage was tracked: the crop is whole. */
    standingCrop?: number;
    /** Absent in older saves: calm until the next day. */
    wind?: { dx: number; dy: number };
    /** Absent in older saves: nothing waiting. */
    pending?: DisasterEvent[];
  }): void {
    if (typeof state !== 'object' || state === null) {
      throw new TypeError('disasters.setState: state must be an object');
    }
    const size = this.width * this.height;
    // Validate every entry before mutating: a rejected restore must leave the
    // world untouched (rng, burning and burnt all stay as they were).
    if (!Array.isArray(state.burning) || !Array.isArray(state.burnt)) {
      throw new RangeError('disasters.setState: burning and burnt must be arrays');
    }
    for (const entry of state.burning) {
      const [index, days] = Array.isArray(entry) ? entry : [];
      if (typeof index !== 'number' || typeof days !== 'number') {
        throw new RangeError('disasters.setState: burning entries must be [number, number]');
      }
      if (!Number.isInteger(index) || index < 0 || index >= size) {
        throw new RangeError(`disasters.setState: burning index ${index} out of bounds`);
      }
      if (!Number.isInteger(days) || days < 0) {
        throw new RangeError(`disasters.setState: burning days ${days} must be a non-negative integer`);
      }
    }
    const snap = state.coldSnap ?? null;
    if (snap !== null && !(Number.isFinite(snap.untilTick) && Number.isFinite(snap.temperatureC))) {
      throw new RangeError('disasters.setState: coldSnap must be two finite numbers');
    }
    for (const index of state.burnt) {
      if (typeof index !== 'number') {
        throw new RangeError('disasters.setState: burnt entries must be numbers');
      }
      if (!Number.isInteger(index) || index < 0 || index >= size) {
        throw new RangeError(`disasters.setState: burnt index ${index} out of bounds`);
      }
    }

    const wind = state.wind ?? { dx: 0, dy: 0 };
    if (!Number.isFinite(wind.dx) || !Number.isFinite(wind.dy)) {
      throw new RangeError('disasters.setState: wind must be two numbers');
    }
    const pending = state.pending ?? [];
    if (
      !Array.isArray(pending) ||
      pending.some((e) => typeof e?.type !== 'string' || typeof e.description !== 'string')
    ) {
      throw new RangeError('disasters.setState: pending must be a list of events');
    }

    this.rng.setState(state.rng);
    this.todayWind = { dx: wind.dx, dy: wind.dy };
    this.events.length = 0;
    for (const e of pending) this.events.push({ ...e });
    this.burning.clear();
    for (const [index, days] of state.burning) {
      this.burning.set(index, days);
    }
    this.burnt.clear();
    for (const index of state.burnt) {
      this.burnt.add(index);
    }
    this.coldSnap = snap && { untilTick: snap.untilTick, temperatureC: snap.temperatureC };
    const clampNonNegative = (value: number): number => {
      if (!Number.isFinite(value)) return value > 0 ? 1 : 0; // NaN → 0, ±Infinity → 0 or 1
      return Math.max(0, value); // compartments are counts; values above one person are legitimate
    };
    this.susceptible = clampNonNegative(state.susceptible);
    this.infected = clampNonNegative(state.infected);
    this.recovered = clampNonNegative(state.recovered);
    this.diseaseActive = Boolean(state.diseaseActive);
    this.famineActive = Boolean(state.famineActive);
    this.coldActive = Boolean(state.coldActive);
    const crop = state.standingCrop ?? 1;
    this.standingCrop = Number.isFinite(crop) ? Math.min(1, Math.max(0, crop)) : 1;
  }

  /* ---------------- natural ignition ---------------- */

  private naturalIgnition(inputs: AdvanceInputs, effects: DisasterEffect[]): void {
    const { season, precipitation } = inputs;
    const dry = season !== 3 && precipitation === 0; // not winter, no rain today
    const summerOrAutumn = season === 1 || season === 2;

    // Lightning strike.
    if (this.rng.nextFloat() < tuning.fire.ignitionLightningPerDay) {
      const index = this.randomFlammableTile();
      if (index !== -1) {
        this.ignite(index, 'lightning');
        this.igniteEffects(index, effects);
      }
    }

    // Dry-weather spontaneous ignition (more likely in summer/autumn).
    if (dry && summerOrAutumn && this.rng.nextFloat() < tuning.fire.ignitionDryWeatherPerDay) {
      const index = this.randomFlammableTile();
      if (index !== -1) {
        this.ignite(index, 'dry weather');
        this.igniteEffects(index, effects);
      }
    }
  }

  private randomFlammableTile(): number {
    // In grid order, not the order the map was laid, so a loaded town draws
    // the same tile as the one it was saved from.
    const list = [...this.flammableTiles].filter((i) => this.canIgnite(i)).sort((a, b) => a - b);
    if (list.length === 0) return -1;
    return list[this.rng.nextInt(0, list.length - 1)]!;
  }

  /* ---------------- fire spread ---------------- */

  private processFire(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const f = tuning.fire;
    /** Tiles going out today, and how. */
    const goingOut = new Map<number, string>();

    for (const [index, burnDaysLeft] of [...this.burning]) {
      const { x: cx, y: cy } = this.tileXY(index);

      // Spread to neighbours.
      for (const { dx, dy } of NEIGHBOURS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) continue;
        const nidx = ny * this.width + nx;
        const ncfg = this.tiles.get(nidx);
        if (!ncfg || !ncfg.flammable) continue;
        if (this.burning.has(nidx) || this.burnt.has(nidx)) continue;

        const dist = Math.hypot(dx, dy);
        const base = f.spreadBasePerDay / dist; // closer neighbours ignite more readily
        const chance = base * materialFactor(ncfg.material) * windFactor(inputs.wind, dx, dy);
        if (this.rng.nextFloat() < chance) {
          this.burning.set(nidx, f.burnDurationDays);
          this.igniteEffects(nidx, effects);
          if (ncfg.hasBuilding) {
            effects.push({ kind: 'kill', target: 'villager', x: nx, y: ny, amount: 0.3, cause: 'fire' });
          }
        }
      }

      // Bucket lines from wells extinguish nearby flames, the fuller the line the better.
      const line = this.buckets.at(cx, cy, f.bucketRangeTiles);
      if (line > 0 && this.rng.nextFloat() < f.bucketExtinguishChancePerDay * line) {
        goingOut.set(index, 'fire put out by a bucket line');
      }

      // Burnout: each day a burning tile loses one day of fuel.
      if (burnDaysLeft - 1 <= 0) {
        goingOut.set(index, 'fire burnt out');
      } else {
        this.burning.set(index, burnDaysLeft - 1);
      }
    }

    for (const [index, how] of goingOut) {
      this.burning.delete(index);
      this.burnt.add(index);
      effects.push({ kind: 'extinguish', target: 'tile', ...this.tileXY(index), amount: 1 });
      stamp('fire', index, 0, how);
    }
  }

  /* ---------------- disease (SIR) ---------------- */

  private processDisease(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const N = Math.max(1, inputs.population);
    const d = tuning.disease;

    // Arrival with migrants or from nowhere known: can seed a new outbreak even
    // when no disease is active (a trader's comes with the visit: trader.ts). This
    // runs before the early return so a fresh outbreak can begin on any day.
    if (!this.diseaseActive) {
      const arrivalRate = inputs.hasMigrant ? d.arrivalMigrantPerYear : 0;
      const dailyArrival = arrivalRate / TICKS_PER_YEAR + d.arrivalBackgroundPerDay;
      if (dailyArrival > 0 && this.rng.nextFloat() < dailyArrival) {
        this.seedDisease(1);
      }
    }

    if (this.infected <= 0 && !this.diseaseActive) return;

    // Initialise compartments on first active day.
    if (this.susceptible === 0 && this.recovered === 0 && this.infected > 0) {
      this.susceptible = N - this.infected;
    }

    let beta = tuning.disease.beta;
    // Worse with malnutrition, cold and crowding.
    beta *= 1 + tuning.disease.malnutritionMultiplier * inputs.malnutrition;
    beta *= 1 + tuning.disease.coldMultiplier * (inputs.temperature < 0 ? 1 : 0);
    beta *= 1 + tuning.disease.crowdingMultiplier * inputs.crowding;
    // Slowed by quarantine and healers.
    if (inputs.hasQuarantine) beta *= 1 - tuning.disease.quarantineReduction;
    beta = Math.max(0, beta);

    const newInfections = beta * (this.susceptible / N) * this.infected;
    const newRecoveries = d.gamma * this.infected;

    this.susceptible = Math.max(0, this.susceptible - newInfections);
    this.infected = Math.max(0, this.infected + newInfections - newRecoveries);
    this.recovered = Math.max(0, this.recovered + newRecoveries);

    if (this.infected < 1) {
      this.diseaseActive = false;
      this.infected = 0;
      this.susceptible = 0;
      this.recovered = 0;
    }

    if (this.infected > 0) {
      const severity = Math.min(1, this.infected / Math.max(1, N));
      stamp('disease', null, severity, `disease spreads — ${Math.round(this.infected)} infected`);
      effects.push({ kind: 'infect', target: 'population', x: 0, y: 0, amount: newInfections });
      effects.push({ kind: 'recover', target: 'population', x: 0, y: 0, amount: newRecoveries });
    }
  }

  /* ---------------- other disasters ---------------- */

  private processFamine(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
  ): void {
    // Famine is the town running short, not an extra loss: hunger kills through
    // the food system and weakens the sick (malnutrition feeds the SIR model).
    const threshold = famineThresholdKg(inputs.population);
    if (inputs.population > 0 && inputs.foodStockKg < threshold) {
      if (!this.famineActive) {
        this.famineActive = true;
        const severity = Math.min(1, 1 - inputs.foodStockKg / threshold);
        const days = Math.floor(inputs.foodStockKg / (threshold / tuning.famine.reserveDays));
        stamp(
          'famine',
          null,
          severity,
          `famine — ${Math.round(inputs.foodStockKg)} kg of food left, ${days} day(s) for ${inputs.population} people`,
        );
      }
    } else {
      this.famineActive = false;
    }
  }

  private processCold(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const c = tuning.cold;
    if (inputs.temperature <= c.temperatureThresholdC) {
      if (!this.coldActive) {
        this.coldActive = true;
        const severity = Math.min(1, (c.temperatureThresholdC - inputs.temperature) / 20);
        stamp('cold', null, severity, `extreme cold — ${inputs.temperature.toFixed(1)} °C`);
        effects.push({ kind: 'kill', target: 'villager', x: 0, y: 0, amount: severity, cause: 'cold' });
      }
    } else {
      this.coldActive = false;
    }
  }

  private processStorm(
    season: number,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const s = tuning.storm;
    if (this.rng.nextFloat() < s.stormChancePerDay) {
      const severity = 0.3 + 0.7 * this.rng.nextFloat();
      stamp('storm', null, severity, `storm — wind damages buildings and crops`);
      if (this.rng.nextFloat() < s.buildingDamageChance) {
        effects.push({ kind: 'damageBuilding', target: 'building', x: 0, y: 0, amount: severity });
      }
      if (this.rng.nextFloat() < s.cropDamageChance && season !== WINTER) {
        this.damageCrop(severity * s.cropLossFraction, effects);
      }
    }
  }

  private processFlood(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const fl = tuning.flood;
    if (inputs.flood && inputs.precipitation > fl.riverOverflowRainMm) {
      if (this.rng.nextFloat() < fl.floodChancePerDay) {
        const severity = 0.4 + 0.6 * this.rng.nextFloat();
        stamp('flood', inputs.flood.y * this.width + inputs.flood.x, severity, 'river floods the floodplain');
        this.floodTown(inputs.flood, severity, inputs.season !== WINTER, effects);
      }
    }
  }

  private processWolf(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const w = tuning.wolf;
    if (inputs.wolfPop > w.wolfPopThreshold && this.rng.nextFloat() < w.attackChancePerDay) {
      const severity = 0.3 + 0.5 * this.rng.nextFloat();
      stamp('wolf', null, severity, 'wolf attack on livestock and villagers');
      effects.push({ kind: 'kill', target: 'villager', x: 0, y: 0, amount: severity * 0.25, cause: 'wolf' });
      effects.push({ kind: 'animalLoss', target: 'herd', x: 0, y: 0, amount: severity * inputs.herdSize });
    }
  }

  private processBlight(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const b = tuning.blight;
    // Blight needs a crop in the ground: fields stand from spring to the
    // harvest at the start of winter.
    if (inputs.cropAcres > 0 && inputs.season !== WINTER && this.rng.nextFloat() < b.blightChancePerDay) {
      const severity = 0.3 + 0.7 * this.rng.nextFloat();
      stamp('blight', null, severity, 'crop blight in the fields');
      this.damageCrop(severity * b.cropLossFraction, effects);
    }
  }

  private processLivestock(
    inputs: AdvanceInputs,
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const l = tuning.livestock;
    if (inputs.herdSize > 0 && this.rng.nextFloat() < l.diseaseChancePerDay) {
      const severity = 0.3 + 0.7 * this.rng.nextFloat();
      stamp('livestock', null, severity, 'livestock disease in the pasture');
      effects.push({
        kind: 'animalLoss',
        target: 'herd',
        x: 0,
        y: 0,
        amount: severity * inputs.herdSize * l.herdLossFraction,
      });
    }
  }

  private processAccident(
    stamp: (type: DisasterType, index: number | null, severity: number, description: string) => void,
    effects: DisasterEffect[],
  ): void {
    const a = tuning.accident;
    if (this.rng.nextFloat() < a.accidentChancePerDay) {
      const severity = 0.2 + 0.6 * this.rng.nextFloat();
      stamp('accident', null, severity, 'work accident');
      effects.push({ kind: 'kill', target: 'villager', x: 0, y: 0, amount: severity, cause: 'accident' });
    }
  }
}
