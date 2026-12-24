/**
 * Travelling traders (BRIEF "Trade"), the town's only outside economy. Once a
 * trading post stands, each month may bring one, likelier in some seasons, to
 * a town of good name, and where a river or roads lead in. The trader walks
 * from the edge of the map to the post, barters there for what the town is
 * short of (barter.ts), stays the day and walks back out.
 *
 * A visit is a plan fixed when it is made (when, by which way, with what), so
 * where the trader is follows from the clock alone.
 */
import simData from '../../../data/sim.json';
import { lotsText, strikeBarter, surplusOf, traderTuning, type Deal, type Lot } from '../barter.js';
import { Building, buildingType } from '../building.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from '../config.js';
import type { Entity } from '../ecs.js';
import type { Pt } from '../pathfind.js';
import { Position } from '../position.js';
import { Xoshiro128StarStar } from '../rng.js';
import { tavernSeats } from '../tavern.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { traderRoutes, type TraderRoute, type TraderWay } from '../trader-route.js';
import type { SavedPart, SimContext, SimSystem } from '../town-types.js';
import type { Town } from '../town.js';

const NAME = 'trader';
const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
const STAY = traderTuning.stayHours * 60;
/** The trader unpacks for this long before the barter. */
const UNPACK = 60;
/** States a trading post is open in. */
const STANDING: ReadonlySet<string> = new Set(['active', 'damaged']);
const SPECIES: readonly string[] = simData.livestock.species.map((s) => s.id);
const { seeds, livestock, rareTools } = traderTuning.wares;

/** One trader's trip, from the edge of the map and back. */
export interface TraderVisit {
  readonly name: string;
  readonly home: string;
  readonly way: TraderWay;
  /** The tick the trader steps onto the map. */
  readonly enters: number;
  readonly path: readonly Pt[];
  /** What the trader carries now: wares, then what the town paid. */
  pack: Lot[];
  /** The barter is over, struck or not. */
  dealt: boolean;
}

/** Where a visiting trader is and what they are about. */
export interface SeenTrader {
  readonly name: string;
  readonly home: string;
  readonly x: number;
  readonly y: number;
  readonly doing: 'coming' | 'trading' | 'leaving';
  /** The tile the trader steps to next; null while standing at the post. */
  readonly next: Pt | null;
}

/** One line of the trade log, for the chronicle. */
export interface TradeNote {
  readonly tick: number;
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

interface SavedTrader {
  rng: [number, number, number, number];
  month: number;
  visit: TraderVisit | null;
  log: TradeNote[];
}

/** Chance that a month brings a trader. */
export function visitChance(season: number, reputation: number, leads: { river: boolean; road: boolean }): number {
  const t = traderTuning;
  const name = 1 - t.reputationWeight + t.reputationWeight * reputation;
  const ways = 1 + (leads.river ? t.riverBonus : 0) + (leads.road ? t.roadBonus : 0);
  return Math.min(1, t.arrivalChancePerMonth[SEASONS[season] ?? 'Spring'] * name * ways);
}

export class TravellingTraders implements SimSystem {
  readonly name = NAME;
  /** Its own stream, so a visit moves no other roll of the seed. */
  private rng = new Xoshiro128StarStar(0);
  private month = 0;
  private visit: TraderVisit | null = null;
  private log: TradeNote[] = [];
  /** The ways in last found, and the gate and walking grid they lead over. */
  private known: { readonly key: string; readonly routes: TraderRoute[] } | null = null;

  constructor(private readonly town: Town) {}

  onInit(ctx: SimContext): void {
    this.rng = new Xoshiro128StarStar((ctx.rng.getState()[0] ^ 0x7ade) >>> 0);
    this.month = ctx.clock.month;
  }

  onTick(ctx: SimContext): void {
    if (ctx.clock.month !== this.month) {
      this.month = ctx.clock.month;
      this.considerVisit(ctx);
    }
    const { visit } = this;
    if (visit === null) return;
    const arrives = visit.enters + visit.path.length - 1;
    if (ctx.tick === visit.enters) {
      const by = visit.way === 'river' ? 'along the river' : 'down the road';
      this.note(ctx.tick, visit, `${who(visit)} comes ${by} with ${lotsText(visit.pack)}`);
    }
    if (ctx.tick === arrives && this.rng.nextBoolean(traderTuning.diseaseChance)) ctx.disasters.seedDisease(1);
    if (!visit.dealt && ctx.tick >= arrives + UNPACK) this.deal(ctx, visit);
    if (ctx.tick > arrives + STAY + visit.path.length - 1) this.visit = null;
  }

  /** A new month: with a post to trade at, someone may set out for the town. */
  private considerVisit(ctx: SimContext): void {
    const post = this.post();
    if (post === null || this.visit !== null || ctx.state.population === 0) return;
    const routes = this.routesTo(post);
    if (routes.length === 0) return;
    const leads = { river: routes.some((r) => r.way === 'river'), road: ctx.state.roadTiles.size > 0 };
    if (!this.rng.nextBoolean(visitChance(ctx.clock.season, ctx.economy.getReputation(), leads))) return;
    const { way, path } = this.pick(routes);
    const midnight = ctx.tick - (ctx.tick % TICKS_PER_DAY);
    const day = this.rng.nextInt(2, DAYS_PER_MONTH - 2);
    this.visit = {
      name: this.pick(traderTuning.names),
      home: this.pick(traderTuning.homes),
      way,
      path,
      enters: Math.max(ctx.tick + 1, midnight + day * TICKS_PER_DAY + traderTuning.arriveHour * 60 - (path.length - 1)),
      pack: [
        { id: this.scarcestSpecies(), units: livestock.units },
        { id: rareTools.item, units: rareTools.units },
        { id: seeds.item, units: seeds.units },
      ],
      dealt: false,
    };
  }

  /** Barter at the post, or find nothing to be had there. */
  private deal(ctx: SimContext, visit: TraderVisit): void {
    visit.dealt = true;
    const { economy } = ctx;
    if (this.post() === null) {
      economy.adjustReputation(traderTuning.wastedTripReputation);
      this.note(ctx.tick, visit, `${who(visit)} finds no trading post standing and turns back`);
      return;
    }
    if (ctx.state.population === 0) {
      this.note(ctx.tick, visit, `${who(visit)} finds no one left to trade with`);
      return;
    }
    const wanted = this.wanted(visit.pack);
    const spare = surplusOf(
      {
        stocks: economy.getStocks(),
        consumptionPerMonth: economy.getConsumptionPerMonth(ctx.state.population, ctx.clock.season === 3),
        foodToSpare: this.foodToSpare(ctx),
      },
      new Set(wanted.map((l) => l.id)),
    );
    const deal = strikeBarter(wanted, spare);
    if (deal.bought.length === 0) {
      economy.adjustReputation(traderTuning.wastedTripReputation);
      const why = wanted.length === 0 ? 'Hollowmere needs nothing from the pack' : 'Hollowmere has nothing to spare in return';
      this.note(ctx.tick, visit, `${who(visit)} finds no bargain at the trading post: ${why}`);
      return;
    }
    this.exchange(visit, deal);
    economy.adjustReputation(traderTuning.tradeReputation);
    this.note(
      ctx.tick,
      visit,
      `${who(visit)} barters at the trading post: Hollowmere gives ${lotsText(deal.paid)} for ${lotsText(deal.bought)}`,
    );
  }

  /** Hand the goods over: what leaves one side arrives at the other. */
  private exchange(visit: TraderVisit, { bought, paid }: Deal): void {
    const { economy } = this.town;
    const pack = new Map(visit.pack.map((l) => [l.id, l.units]));
    for (const { id, units } of paid) {
      economy.withdraw(id, units);
      pack.set(id, (pack.get(id) ?? 0) + units);
    }
    for (const { id, units } of bought) {
      if (SPECIES.includes(id)) economy.addAnimals(id, units);
      else economy.putBack(id, units);
      pack.set(id, pack.get(id)! - units);
    }
    visit.pack = [...pack].filter(([, units]) => units > 0).map(([id, units]) => ({ id, units }));
  }

  /** What the town is short of among the trader's wares, in pack order. */
  private wanted(pack: readonly Lot[]): Lot[] {
    const { economy, state } = this.town;
    const enough = new Map([seeds, rareTools].map((w) => [w.item, w.wantPerPerson * state.population]));
    const pastures = economy.getState().pastures.length > 0;
    return pack.flatMap(({ id, units }) => {
      const short = SPECIES.includes(id)
        ? pastures ? livestock.wantHead - this.herd(id) : 0
        : Math.ceil((enough.get(id) ?? 0) - economy.getStock(id));
      return short > 0 ? [{ id, units: Math.min(units, short) }] : [];
    });
  }

  private foodToSpare(ctx: SimContext): boolean {
    const eaten = ctx.state.population * ctx.tuning.foodPerPersonPerDay;
    return ctx.state.food + ctx.economy.famineFoodKg() >= eaten * traderTuning.edibleReserveDays;
  }

  private herd(species: string): number {
    return this.town.economy.getState().pastures.reduce((n, p) => n + (p.animals.get(species) ?? 0), 0);
  }

  /** The animal the town has fewest of (data order breaks ties): word of what
   *  a town lacks travels, and a lost species comes back no other way. */
  private scarcestSpecies(): string {
    return SPECIES.reduce((best, id) => (this.herd(id) < this.herd(best) ? id : best));
  }

  /** The trading post traders come to, or null when none stands. */
  postEntity(): Entity | null {
    return this.post()?.entity ?? null;
  }

  /** The first standing trading post, or null. */
  private post(): { entity: Entity; building: Building; at: Pt } | null {
    for (const [entity, building, pos] of this.town.world.query(Building, Position)) {
      if (building.typeId === 'tradingPost' && STANDING.has(building.state)) return { entity, building, at: [pos.x, pos.y] };
    }
    return null;
  }

  /** The ways to the tile before the post's front. Without a map there is no
   *  travel: the trader is simply there. */
  private routesTo(post: { at: Pt }): TraderRoute[] {
    const { map, moveGrid, world } = this.town;
    if (map === null || moveGrid === null) return [{ way: 'road', path: [post.at] }];
    const built = new Set<string>();
    for (const [, b, pos] of world.query(Building, Position)) for (const f of b.footprint) built.add(`${pos.x + f.dx},${pos.y + f.dy}`);
    const free = (x: number, y: number): boolean => !built.has(`${x},${y}`) && moveGrid.cost(x, y).walkable;
    const gate = tavernSeats(post.at, buildingType('tradingPost').footprint, free)[0];
    if (gate === undefined) return [];
    // The search covers the whole map, and month after month finds the same.
    const key = `${gate} ${moveGrid.revision}`;
    if (this.known?.key !== key) this.known = { key, routes: traderRoutes(map, moveGrid, gate) };
    return this.known.routes;
  }

  private pick<T>(from: readonly T[]): T {
    return from[this.rng.nextInt(0, from.length - 1)];
  }

  private note(tick: number, visit: TraderVisit, text: string): void {
    const [x, y] = visit.path[visit.path.length - 1];
    this.log.push({ tick, text, x, y });
  }

  /** The trader on the map now, or null. Pure read. */
  seen(): SeenTrader | null {
    const { visit } = this;
    const since = this.town.clock.ticks - (visit?.enters ?? Infinity);
    if (visit === null || since < 0) return null;
    const { name, home, path } = visit;
    const last = path.length - 1;
    const back = since - last - STAY;
    const at = back > 0 ? last - back : Math.min(since, last);
    if (at < 0) return null;
    const doing = back > 0 ? 'leaving' : since < last ? 'coming' : 'trading';
    const next = doing === 'trading' ? null : (path[at + (doing === 'coming' ? 1 : -1)] ?? null);
    return { name, home, x: path[at][0], y: path[at][1], doing, next };
  }

  /** What the trading post is doing now, in one line for the inspector. */
  activity(): string {
    const trader = this.seen();
    if (trader === null) return 'open, no trader in town';
    if (trader.doing === 'coming') return `${who(trader)} is on the way`;
    if (trader.doing === 'leaving') return `${who(trader)} has just left`;
    return this.visit!.dealt ? `${who(trader)} is packing up` : `${who(trader)} is laying out wares`;
  }

  /** Every arrival and barter so far, oldest first. */
  notes(): readonly TradeNote[] {
    return this.log;
  }

  readonly saved: SavedPart = {
    key: NAME,
    take: (): SavedTrader =>
      copyOf({ rng: this.rng.getState(), month: this.month, visit: this.visit, log: this.log }),
    read: (value) => {
      // A save from before traders: nobody on the way, and the month as loaded.
      if (value === undefined) return () => Object.assign(this, { visit: null, log: [], month: this.town.clock.month });
      const { rng, month, visit, log } = readTrader(value);
      return () => {
        this.rng.setState(rng);
        Object.assign(this, { month, visit, log });
      };
    },
  };
}

const who = (t: { name: string; home: string }): string => `Trader ${t.name} of ${t.home}`;

/** A copy the running town cannot change: it marks a visit dealt, swaps its
 *  pack and adds to the log, but never edits a tile, lot or note. */
function copyOf({ rng, month, visit, log }: SavedTrader): SavedTrader {
  return { rng: [...rng], month, visit: visit && { ...visit, path: [...visit.path], pack: [...visit.pack] }, log: [...log] };
}

function readTrader(value: unknown): SavedTrader {
  const bad = (what: string): never => {
    throw new RangeError(`settlement.setState: trader.${what} is malformed`);
  };
  const isTile = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every(Number.isInteger);
  if (typeof value !== 'object' || value === null) return bad('state');
  const saved = value as SavedTrader;
  const { month, visit, log } = saved;
  const rng = Xoshiro128StarStar.validateState(saved.rng);
  if (!Number.isInteger(month)) return bad('month');
  const noteOk = (n: TradeNote): boolean =>
    typeof n?.text === 'string' && Number.isInteger(n.tick) && Number.isInteger(n.x) && Number.isInteger(n.y);
  if (!Array.isArray(log) || !log.every(noteOk)) return bad('log');
  if (visit !== null) {
    const lotOk = (l: Lot): boolean =>
      typeof l?.id === 'string' && Object.hasOwn(traderTuning.values, l.id) && Number.isInteger(l.units) && l.units > 0;
    if (typeof visit !== 'object' || typeof visit.name !== 'string' || typeof visit.home !== 'string') return bad('visit');
    if ((visit.way !== 'road' && visit.way !== 'river') || typeof visit.dealt !== 'boolean') return bad('visit');
    if (!Number.isInteger(visit.enters)) return bad('visit.enters');
    if (!Array.isArray(visit.path) || visit.path.length === 0 || !visit.path.every(isTile)) return bad('visit.path');
    if (!Array.isArray(visit.pack) || !visit.pack.every(lotOk)) return bad('visit.pack');
  }
  return copyOf({ rng, month, visit, log });
}

registerTownSystem({ name: NAME, order: TICK_ORDER.tradeAndMigration, create: (town) => new TravellingTraders(town) });

/** The traders of a running town, for the inspector, chronicle and renderer. */
export function traderOf(town: Town): TravellingTraders {
  return town.systems.named(NAME) as TravellingTraders;
}
