/**
 * Home stocks (BRIEF "Genre reference"): each lived-in tent or house keeps its
 * own food and firewood. Residents walk to storage and carry more back when it
 * runs low; meals and the hearth draw it down; a home without firewood is cold
 * however full the town store is.
 */
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { Settlement, type WorldState } from '../src/sim/settlement.js';
import { generateWorld } from '../src/sim/worldgen.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { NeedsEngine, createNeeds } from '../src/sim/needs.js';
import { Building } from '../src/sim/building.js';
import { World } from '../src/sim/ecs.js';
import { HOME_STOCK, HomeStock, Households } from '../src/sim/home-stock.js';
import { Position } from '../src/sim/position.js';
import { Movement, Villager } from '../src/sim/villager.js';
import { Hauling, householdTrip } from '../src/sim/haul.js';
import simData from '../data/sim.json';

const SEED = 42;
const world = generateWorld(SEED);
const WINTER_START = 270 * TICKS_PER_DAY;
const FOOD_PER_DAY = simData.settlement.foodPerPersonPerDay;
const WOOD_PER_DAY = simData.economy.consumptionPerPersonPerDay.firewoodKg;

const town = (): Settlement => new Settlement(SEED, world);
const run = (s: Settlement, ticks: number): void => {
  for (let i = 0; i < ticks; i++) s.tick();
};
const firewoodInStore = (s: Settlement): number => s.getBoardKnowledge().stocks.get('firewood') ?? 0;
const sum = (ns: readonly number[]): number => ns.reduce((a, b) => a + b, 0);

/** The town as saved, moved to `tick`, with `firewoodKg` in the town store and
 *  every home's stock replaced. */
function at(tick: number, firewoodKg: number, home: { foodKg: number; firewoodKg: number }): Settlement {
  const s = town();
  run(s, 1);
  const state = s.getState();
  const stocks = state.economy.stocks.filter(([id]) => id !== 'firewood');
  if (firewoodKg > 0) stocks.push(['firewood', firewoodKg]);
  s.setState({
    ...state,
    tickCount: tick,
    economy: { ...state.economy, stocks },
    homeStocks: state.homeStocks!.map((h) => ({ ...h, ...home, fed: false, lit: false })),
  });
  return s;
}

/** Residents of each home, by home index. */
const lived = (s: Settlement) => s.getHomeStocks().filter((h) => h.residents > 0);

/** Every load on its way to a home: who carries it, of what, how much. */
function homeLoads(s: Settlement): Array<{ entity: number; type: string; quantity: number }> {
  return s
    .getState()
    .construction!.hauls.filter((h) => h.kind === 'home' &&h.state === 'carrying')
    .map((h) => ({ entity: s.agentView().entityOf(h.hauler!)!, type: h.typeId, quantity: h.pickedUp }));
}

describe('a home running low', () => {
  it('sends one of its own residents to storage, who carries the goods back', () => {
    const s = at(8 * 60 - 1, 60, { foodKg: 0, firewoodKg: 50 });
    const storage = s.getCampLayout()!.stockpile;
    const before = lived(s);
    const storeBefore = s.getFood();
    expect(before.every((h) => h.foodKg === 0)).toBe(true);

    s.tick(); // the hour turns: every home asks for food
    const errands = s.getState().construction!.hauls.filter((h) => h.kind === 'home');
    expect(errands.map((h) => h.dest).sort()).toEqual(before.map((h) => `tent:${h.home}`).sort());
    const homes = s.getState().homes!.of;
    for (const e of errands) {
      expect(e).toMatchObject({ typeId: 'food', state: 'assigned', source: 'stockpile' });
      expect(`tent:${homes[e.hauler!]}`).toBe(e.dest);
    }
    // Nothing has moved yet: the food is still in the store.
    expect(s.getFood()).toBe(storeBefore);
    expect(lived(s).every((h) => h.foodKg === 0)).toBe(true);

    // Follow the first carrier: to the storage, one tile a tick, then home.
    const errand = errands[0];
    const carrier = s.agentView().entityOf(errand.hauler!)!;
    const home = Number(errand.dest.toString().slice('tent:'.length));
    const where = () => s.getVillagerPositions().find((p) => p.entity === carrier)!;
    let last = where();
    let pickedUpAt: { x: number; y: number } | null = null;
    let carriedKg = 0;
    for (let i = 0; i < 200 && lived(s).find((h) => h.home === home)!.foodKg === 0; i++) {
      s.tick();
      const now = where();
      expect(Math.abs(now.x - last.x) + Math.abs(now.y - last.y)).toBeLessThanOrEqual(1);
      last = now;
      const load = homeLoads(s).find((l) => l.entity === carrier);
      if (load && pickedUpAt === null) {
        pickedUpAt = { x: now.x, y: now.y };
        carriedKg = load.quantity;
        const v = s.getVillagers().find((x) => x.entity === carrier)!;
        expect(v).toMatchObject({ carrying: true, carryingItem: 'food' });
      }
    }
    expect(pickedUpAt).toEqual(storage);
    expect({ x: last.x, y: last.y }).toEqual(s.getCampLayout()!.tents[home]);
    expect(carriedKg).toBeGreaterThan(0);
    expect(lived(s).find((h) => h.home === home)!.foodKg).toBe(carriedKg);
  });

  it('moves the food, never makes it: the store loses what the homes gain', () => {
    const s = at(8 * 60 - 1, 60, { foodKg: 0, firewoodKg: 0 });
    const food = s.getFood();
    const wood = firewoodInStore(s);
    run(s, 4 * 60);
    const homes = lived(s);
    expect(homes.every((h) => h.foodKg > 0 && h.firewoodKg > 0)).toBe(true);
    expect(s.getFood() + sum(homes.map((h) => h.foodKg))).toBeCloseTo(food, 9);
    expect(firewoodInStore(s) + sum(homes.map((h) => h.firewoodKg))).toBeCloseTo(wood, 9);
  });

  it('walks every trip one tile a tick, from setting off to back at work', () => {
    const s = at(8 * 60 - 30, 60, { foodKg: 0, firewoodKg: 0 });
    const ecs = s.agentView().world;
    let last = new Map(s.getVillagerPositions().map((p) => [p.entity, p]));
    // Two days of trips, one from every home on every hour: some set off in
    // the middle of a walk, whose route must not be picked up again after.
    let setOffWalking = 0;
    for (let i = 0; i < 2 * TICKS_PER_DAY; i++) {
      if (s.getTickCount() % 60 === 59) for (const [, stock] of ecs.query(HomeStock)) stock.foodKg = 0;
      const walking = new Set([...ecs.query(Villager, Movement, Hauling)].filter(([, , m, h]) => m.path.length > 0 && h.jobEntity === null).map(([e]) => e));
      s.tick();
      for (const e of walking) if (householdTrip(ecs, e) !== null) setOffWalking++;
      const now = new Map(s.getVillagerPositions().map((p) => [p.entity, p]));
      for (const [entity, p] of now) {
        const was = last.get(entity)!;
        expect(Math.abs(p.x - was.x) + Math.abs(p.y - was.y), `villager ${entity} at minute ${i}`).toBeLessThanOrEqual(1);
      }
      last = now;
    }
    expect(setOffWalking).toBeGreaterThan(0);
    expect(lived(s).every((h) => h.firewoodKg > 0)).toBe(true);
  });

  it('leaves a well stocked home alone', () => {
    const plenty = HOME_STOCK.targetDays;
    const s = at(8 * 60 - 1, 60, { foodKg: plenty, firewoodKg: plenty });
    run(s, 4 * 60);
    expect(s.getState().construction!.hauls.filter((h) => h.kind === 'home')).toEqual([]);
    expect(lived(s).every((h) => h.foodKg === plenty && h.firewoodKg === plenty)).toBe(true);
  });

  it('a home with nobody who can walk gets its goods from a neighbour', () => {
    const s = at(8 * 60 - 1, 60, { foodKg: 50, firewoodKg: 50 });
    const { world: ecs } = s.agentView();
    const [{ home }] = lived(s);
    const homeOf = (entity: number): number | null => ecs.getComponent(entity, Villager)!.home;
    // Villagers born in town have no place on the map (lifecycle.ts births).
    for (const [entity] of [...ecs.query(Villager)]) if (homeOf(entity) === home) ecs.removeComponent(entity, Position);
    const tent = s.getHomeStocks().find((h) => h.home === home)!;
    const [stock] = [...ecs.query(HomeStock)].map(([, st]) => st).slice(home, home + 1);
    expect(stock.foodKg).toBe(tent.foodKg);
    stock.foodKg = 0;
    s.tick();
    const [trip, ...others] = s.getState().construction!.hauls.filter((h) => h.kind === 'home');
    expect(others).toEqual([]);
    expect(trip).toMatchObject({ dest: `tent:${home}`, typeId: 'food' });
    expect(homeOf(s.agentView().entityOf(trip.hauler!)!)).not.toBe(home);
    run(s, 60);
    expect(s.getHomeStocks().find((h) => h.home === home)!.foodKg).toBeGreaterThan(0);
  });

  it('a carrier who dies on the way frees the home to send another', () => {
    const s = at(8 * 60 - 1, 60, { foodKg: 0, firewoodKg: 50 });
    s.tick();
    const trip = s.getState().construction!.hauls.find((h) => h.kind === 'home')!;
    s.agentView().world.getComponent(s.agentView().entityOf(trip.hauler!)!, Villager)!.dead = true;
    s.tick();
    expect(s.getState().construction!.hauls.some((h) => h.hauler === trip.hauler)).toBe(false);
    run(s, 2 * 60);
    const home = Number(trip.dest.toString().slice('tent:'.length));
    expect(s.getHomeStocks().find((h) => h.home === home)!.foodKg).toBeGreaterThan(0);
  });

  it('sends nobody for firewood the store does not have', () => {
    const s = at(8 * 60 - 1, 0, { foodKg: 50, firewoodKg: 0 });
    run(s, 4 * 60);
    expect(s.getState().construction!.hauls.filter((h) => h.kind === 'home')).toEqual([]);
  });
});

describe('meals and the hearth draw the home down', () => {
  it('each home eats and burns its own residents share a day, not the store', () => {
    const s = at(WINTER_START + 6 * 60, 500, { foodKg: 50, firewoodKg: 50 });
    const before = lived(s);
    const wood = firewoodInStore(s);
    run(s, TICKS_PER_DAY);
    for (const h of lived(s)) {
      const was = before.find((b) => b.home === h.home)!;
      expect(was.firewoodKg - h.firewoodKg).toBeCloseTo(h.residents * WOOD_PER_DAY, 9);
      // Food rots a little in the larder as well as being eaten.
      expect(was.foodKg - h.foodKg).toBeGreaterThanOrEqual(h.residents * FOOD_PER_DAY);
      expect(was.foodKg - h.foodKg).toBeLessThan(h.residents * FOOD_PER_DAY + 0.5);
    }
    // The workshops may add to the store; no hearth took from it.
    expect(firewoodInStore(s)).toBeGreaterThanOrEqual(wood);
  });
});

describe('a house with no firewood', () => {
  /** Mean warmth of the living. */
  const warmth = (s: Settlement): number => {
    const vs = s.getVillagers().filter((v) => !v.dead);
    return sum(vs.map((v) => v.warmth)) / vs.length;
  };

  it('is cold while the store is full, until someone fetches it', () => {
    // 21:00 on a winter evening: nobody walks to storage before dawn.
    const s = at(WINTER_START + 45 * TICKS_PER_DAY + 21 * 60, 500, { foodKg: 50, firewoodKg: 0 });
    const heated = at(WINTER_START + 45 * TICKS_PER_DAY + 21 * 60, 500, { foodKg: 50, firewoodKg: 50 });
    expect(warmth(s)).toBe(warmth(heated));
    run(s, 8 * 60);
    run(heated, 8 * 60);
    expect(firewoodInStore(s)).toBeGreaterThanOrEqual(500);
    expect(lived(s).every((h) => !h.warm)).toBe(true);
    expect(lived(heated).every((h) => h.warm)).toBe(true);
    expect(warmth(s)).toBeLessThan(warmth(heated) - 0.02);

    // A burning hearth holds off the coldest night of the year.
    expect(warmth(heated)).toBe(1);

    // Morning, light only towards 08:00 at this time of year (climate.ts
    // dayHours): someone goes for wood, and the hearths are lit.
    run(s, 5 * 60);
    const homes = lived(s);
    expect(homes.every((h) => h.firewoodKg > 0 && h.warm)).toBe(true);
    // Those out at work by day are in the cold; a night by the lit hearth
    // warms them all up again.
    const chilled = warmth(s);
    run(s, 19 * 60);
    expect(warmth(s)).toBeGreaterThan(chilled + 0.05);
  });
});

describe('a lit hearth', () => {
  /** Warmth after a day at the coldest temperature the town's winter draws
   *  (annual mean - amplitude - half the daily noise of 8). */
  const afterColdestDay = (homeFirewood: boolean): number => {
    const { temperatureAnnualMean, temperatureAnnualAmplitude } = simData.climate;
    const needs = createNeeds();
    new NeedsEngine().update(
      needs,
      {
        temperature: temperatureAnnualMean - temperatureAnnualAmplitude - 4,
        sheltered: true, homeFirewood, clothingCondition: 1,
        ate: true, drank: true, slept: true, socialized: true, feltSafe: true, feltPurposeful: true, ageYears: 30,
      },
      TICKS_PER_DAY,
    );
    return needs.warmth;
  };

  it('keeps a home comfortable on the coldest day of winter; without one it is cold', () => {
    expect(afterColdestDay(true)).toBe(1);
    expect(afterColdestDay(false)).toBeLessThan(0.9);
  });
});

describe('save and load', () => {
  const hash = (state: WorldState): string => createHash('sha256').update(JSON.stringify(state)).digest('hex');

  it('keeps every home stock and errand, and the loaded town runs on the same', () => {
    const s = at(8 * 60 - 1, 60, { foodKg: 0.1, firewoodKg: 0.1 });
    let ticks = 0;
    while (homeLoads(s).length === 0 && ticks++ < 100) s.tick();
    expect(homeLoads(s).length).toBeGreaterThan(0);
    const saved = JSON.parse(JSON.stringify(s.getState())) as WorldState;
    // Pasture herds are Maps (worker/save.ts jsonSerialize writes them as pairs).
    saved.economy = s.getState().economy;
    const loaded = town();
    loaded.setState(saved);
    expect(loaded.getHomeStocks()).toEqual(s.getHomeStocks());
    for (let i = 0; i < 6; i++) {
      run(s, 60);
      run(loaded, 60);
      expect(loaded.getHomeStocks()).toEqual(s.getHomeStocks());
      expect(loaded.getState().construction).toEqual(s.getState().construction);
    }
  });

  it('counts home stocks in the state hash', () => {
    const a = at(600, 60, { foodKg: 1, firewoodKg: 1 });
    const b = at(600, 60, { foodKg: 1, firewoodKg: 2 });
    expect(hash(a.getState())).not.toBe(hash(b.getState()));
  });

  it('rejects a malformed home stock before touching the town', () => {
    const s = town();
    run(s, 1);
    const good = s.getState();
    const bad = { ...good, homeStocks: [{ ...good.homeStocks![0], foodKg: -1 }] };
    expect(() => s.setState(bad)).toThrow(RangeError);
    expect(s.getState()).toEqual(good);
  });

  it('loads a save from before homes had stocks, with bare homes', () => {
    const s = town();
    run(s, 600);
    const old = { ...s.getState() };
    delete old.homeStocks;
    old.construction = { ...old.construction!, hauls: old.construction!.hauls.filter((h) => h.kind !== 'home') };
    const loaded = town();
    loaded.setState(old);
    expect(lived(loaded).length).toBeGreaterThan(0);
    expect(lived(loaded).every((h) => h.foodKg === 0 && h.firewoodKg === 0)).toBe(true);
    run(loaded, 60);
  });
});

describe('the houses of a town', () => {
  /** Tent, house that stands, house still being built: homes `tents`, `tents + 1`. */
  function twoHouses(): { households: Households; ecs: World; built: number } {
    const ecs = new World();
    const households = new Households({ tents: 1, standing: () => '10', genealogyOf: (e) => e });
    households.reset(ecs, [{ x: 0, y: 0 }]);
    const place = (typeId: string, x: number, state: string): number => {
      const e = ecs.createEntity();
      ecs.addComponent(e, Position, { x, y: 5 });
      ecs.addComponent(e, Building, { typeId, state });
      return e;
    };
    place('well', 2, 'active'); // no house: it takes no home number
    const built = place('woodenHouse', 5, 'active');
    place('stoneHouse', 9, 'planned');
    return { households, ecs, built };
  }

  it('are numbered after the tents, finished or not, and found by where they stand', () => {
    const { households, built } = twoHouses();
    expect(households.houseAt(5, 5, 'woodenHouse')).toMatchObject({ entity: built, home: 1 });
    expect(households.houseAt(9, 5, 'stoneHouse')).toMatchObject({ home: 2, building: { state: 'planned' } });
    expect(households.houseAt(5, 5, 'stoneHouse')).toBeNull();
    expect(households.houseAt(2, 5, 'well')).toBeNull();
  });

  it('are a home to live in once finished; a tent, a site and no home are not', () => {
    const { households } = twoHouses();
    expect([null, 0, 1, 2, 3].map((home) => households.isHouse(home))).toEqual([false, false, true, false, false]);
  });

  it('are counted again when one goes, with nobody saying so', () => {
    const { households, ecs, built } = twoHouses();
    households.stockOf(1)!.foodKg = 3;
    ecs.destroyEntity(built);
    // The planned house is house 0 now, and '1' marks it standing.
    expect(households.homes()).toHaveLength(2);
    expect(households.stockOf(1)).toMatchObject({ foodKg: 0 });
  });
});

describe('moving house', () => {
  it('an emptied tent leaves nothing behind: its stock goes back to the store', () => {
    const s = at(10 * 60, 60, { foodKg: 5, firewoodKg: 5 });
    const state = s.getState();
    const [first] = lived(s);
    // Everyone of the first tent moves out (to no home at all).
    s.setState({ ...state, homes: { ...state.homes!, of: state.homes!.of.map((h) => (h === first.home ? null : h)) } });
    const wood = firewoodInStore(s);
    run(s, TICKS_PER_DAY - 10 * 60);
    expect(s.getHomeStocks().find((h) => h.home === first.home)).toMatchObject({ foodKg: 0, firewoodKg: 0 });
    expect(firewoodInStore(s)).toBeCloseTo(wood + 5, 9);
  });
});
