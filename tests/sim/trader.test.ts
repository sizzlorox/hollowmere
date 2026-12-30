/**
 * BRIEF "Trade": travelling traders arrive by river or road, weighted by
 * season and reputation, and barter at a trading post for seeds, livestock
 * and rare tools. The council has the post built; goods only change hands.
 */
import { describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { isBarterable, lotsText, strikeBarter, surplusOf, traderTuning, type Lot } from '../../src/sim/barter.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Council, type TownBoardKnowledge } from '../../src/sim/council.js';
import { CostGrid } from '../../src/sim/pathfind.js';
import { Position } from '../../src/sim/position.js';
import { Settlement } from '../../src/sim/settlement.js';
import { FOOD_POOL, GOODS } from '../../src/sim/storage.js';
import { traderOf, visitChance } from '../../src/sim/systems/trader.js';
import { traderRoutes } from '../../src/sim/trader-route.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { awaitTrader, MONTH, passTime, raisePost } from './trader-town.js';

const map = generateWorld(42);
const SPECIES = simData.livestock.species.map((s) => s.id);

function townWithPost(): Settlement {
  const town = new Settlement(42, map);
  raisePost(town);
  return town;
}

/** Everything the trader is carrying, from the save (what the player's file holds). */
function pack(town: Settlement): readonly Lot[] {
  return (traderOf(town).saved.take() as { visit: { pack: Lot[] } | null }).visit?.pack ?? [];
}

/** Every good and animal in the town and in the trader's pack, by id. */
function everything(town: Settlement): Record<string, number> {
  const total = new Map<string, number>(town.economy.getStocks());
  const add = (id: string, n: number): void => void total.set(id, (total.get(id) ?? 0) + n);
  for (const { id, units } of pack(town)) add(id, units);
  for (const p of town.economy.getState().pastures) for (const [id, n] of p.animals) add(id, n);
  return Object.fromEntries([...total].filter(([, n]) => n > 0).sort(([a], [b]) => (a < b ? -1 : 1)));
}

const texts = (town: Settlement): string[] =>
  traderOf(town)
    .notes()
    .map((n) => n.text);
const dealt = (town: Settlement) => (): boolean => / barters | finds /.test(texts(town).at(-1) ?? '');

describe('the council orders a trading post', () => {
  function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
    return {
      tick: 0,
      year: 3,
      month: 5,
      season: 1,
      population: traderTuning.minPopulation,
      stocks: new Map([['food', 9000]]),
      consumptionPerMonth: new Map([['food', 100]]),
      productionPerMonth: new Map([['food', 400]]),
      housingCapacity: 60,
      housingOccupied: 12,
      children: 0,
      dead: 0,
      standing: new Map([
        ['woodenHouse', 1],
        ['hunterLodge', 1],
        ['woodcutter', 1],
        ['well', 1],
        ['townBoard', 1],
      ]),
      underway: new Map(),
      bridgeSite: null,
      ...over,
    };
  }
  const orders = (b: TownBoardKnowledge): number => {
    const council = new Council(1);
    const decisions = council.act(b.tick, b, council.prioritise(council.assess(b), b));
    return decisions.filter((d) => d.type === 'project' && d.buildingTypeId === 'tradingPost').length;
  };

  it('orders one for a settled town of enough people', () => {
    expect(orders(board())).toBe(1);
  });
  it('orders none below that size, while one stands or is under way, or with food running out', () => {
    expect(orders(board({ population: traderTuning.minPopulation - 1 }))).toBe(0);
    const standing = board().standing!;
    expect(orders(board({ standing: new Map([...standing, ['tradingPost', 1]]) }))).toBe(0);
    expect(orders(board({ underway: new Map([['tradingPost', 1]]) }))).toBe(0);
    expect(orders(board({ stocks: new Map([['food', 50]]), productionPerMonth: new Map() }))).toBe(0);
  });
});

describe('who comes, and by which way', () => {
  const no = { river: false, road: false };

  it('is likelier in the good seasons, for a town of good name, and where ways lead in', () => {
    const chances = simData.trader.arrivalChancePerMonth;
    const bySeason = [0, 1, 2, 3].map((s) => visitChance(s, 1, no));
    expect(bySeason).toEqual([chances.Spring, chances.Summer, chances.Autumn, chances.Winter]);
    expect(Math.min(...bySeason)).toBe(bySeason[3]);
    expect(visitChance(1, 0.9, no)).toBeGreaterThan(visitChance(1, 0.1, no));
    expect(visitChance(1, 0, no)).toBeGreaterThan(0);
    expect(visitChance(1, 0.5, { river: true, road: false })).toBeGreaterThan(visitChance(1, 0.5, no));
    expect(visitChance(1, 0.5, { river: true, road: true })).toBeGreaterThan(
      visitChance(1, 0.5, { river: true, road: false }),
    );
  });

  it('nobody comes without a trading post, nor to a site still being built', () => {
    const bare = new Settlement(42, map);
    const site = new Settlement(42, map);
    raisePost(site, 'under construction');
    for (const town of [bare, site]) {
      expect(passTime(town, 48 * MONTH, () => traderOf(town).seen() !== null)).toBe(false);
      expect(texts(town)).toEqual([]);
    }
  });

  it('walks in from the edge of the map, by land and along a river that runs off it', () => {
    const size = 9;
    const river = (x: number): boolean => x === 7;
    const grid = new CostGrid(size, size, (x) => ({ walkable: !river(x), cost: river(x) ? 0 : 1 }));
    const world = {
      getTile: (x: number, y: number) => (x < 0 || y < 0 || x >= size || y >= size ? undefined : { river: river(x) }),
    };
    const routes = traderRoutes(world, grid, [3, 4]);
    expect(routes.map((r) => r.way)).toEqual(['road', 'river']);
    for (const { way, path } of routes) {
      const [x, y] = path[0];
      expect(x === 0 || y === 0 || x === size - 1 || y === size - 1).toBe(true);
      expect(path.at(-1)).toEqual([3, 4]);
      expect(Math.abs(x - 7) === 1).toBe(way === 'river');
      for (let i = 1; i < path.length; i++) {
        expect(Math.max(Math.abs(path[i][0] - path[i - 1][0]), Math.abs(path[i][1] - path[i - 1][1]))).toBe(1);
        expect(grid.cost(path[i][0], path[i][1]).walkable).toBe(true);
      }
    }
  });

  it('finds no way to a post that water cuts off', () => {
    const moat = (x: number, y: number): boolean => Math.max(Math.abs(x - 4), Math.abs(y - 4)) === 2;
    const grid = new CostGrid(9, 9, (x, y) => ({ walkable: !moat(x, y), cost: moat(x, y) ? 0 : 1 }));
    expect(traderRoutes({ getTile: () => ({ river: false }) }, grid, [4, 4])).toEqual([]);
  });
});

describe('a visit', () => {
  it('steps in from the edge, stands before the post by day, and walks back out', () => {
    const town = townWithPost();
    const traders = traderOf(town);
    awaitTrader(town);
    const first = traders.seen()!;
    expect(first.x === 0 || first.y === 0 || first.x === map.width - 1 || first.y === map.height - 1).toBe(true);
    const walked = [first];
    passTime(town, 2 * TICKS_PER_DAY, () => {
      const now = traders.seen();
      if (now) walked.push(now);
      return now === null;
    });
    expect(traders.seen()).toBeNull();
    for (let i = 1; i < walked.length; i++) {
      expect(
        Math.max(Math.abs(walked[i].x - walked[i - 1].x), Math.abs(walked[i].y - walked[i - 1].y)),
      ).toBeLessThanOrEqual(1);
    }
    expect([...new Set(walked.map((w) => w.doing))]).toEqual(['coming', 'trading', 'leaving']);
    expect([walked.at(-1)!.x, walked.at(-1)!.y]).toEqual([first.x, first.y]);

    const at = walked.find((w) => w.doing === 'trading')!;
    const [[, post, pos]] = [...town.world.query(Building, Position)].filter(([, b]) => b.typeId === 'tradingPost');
    const gaps = post.footprint.map((f) => Math.max(Math.abs(pos.x + f.dx - at.x), Math.abs(pos.y + f.dy - at.y)));
    expect(Math.min(...gaps)).toBe(1);
  });
});

describe('the exchange', () => {
  it('moves goods between town and trader and makes or loses none', () => {
    const town = townWithPost();
    town.economy.putBack('log', 1000);
    town.economy.withdraw('grain', 1e6);
    town.economy.adjustReputation(-0.5);
    awaitTrader(town);
    const before = everything(town);
    const had = { log: town.economy.getStock('log'), grain: town.economy.getStock('grain') };
    const name = town.economy.getReputation();
    passTime(town, TICKS_PER_DAY, dealt(town));
    expect(texts(town).at(-1)).toMatch(
      /^Trader \w+ of \w+ barters at the trading post: Hollowmere gives \d+ logs.* for .*\d+ kg of grain/,
    );
    expect(everything(town)).toEqual(before);
    expect(town.economy.getStock('log')).toBeLessThan(had.log);
    expect(town.economy.getStock('grain')).toBeGreaterThan(had.grain);
    expect(town.economy.getReputation()).toBeGreaterThan(name);
  });

  it('a town with nothing to spare trades nothing, and word of it gets round', () => {
    const town = townWithPost();
    for (const id of [...town.economy.getStocks().keys()]) town.economy.withdraw(id, 1e6);
    awaitTrader(town);
    const before = everything(town);
    const name = town.economy.getReputation();
    passTime(town, TICKS_PER_DAY, dealt(town));
    expect(texts(town).at(-1)).toMatch(/finds no bargain .*nothing to spare/);
    expect(everything(town)).toEqual(before);
    expect(town.economy.getReputation()).toBeLessThan(name);
  });

  it('a post that burns down while the trader is on the road ends in a wasted trip', () => {
    const town = new Settlement(42, map);
    const post = raisePost(town);
    town.economy.putBack('log', 1000);
    awaitTrader(town);
    const before = everything(town);
    town.world.destroyEntity(post);
    passTime(town, TICKS_PER_DAY, dealt(town));
    expect(texts(town).at(-1)).toMatch(/finds no trading post standing/);
    expect(everything(town)).toEqual(before);
  });

  it('a town that dies out while the trader is on the road trades nothing with them', () => {
    const town = townWithPost();
    awaitTrader(town);
    const before = everything(town);
    (town.buildContext().state as { population: number }).population = 0;
    expect(passTime(town, 2 * TICKS_PER_DAY, dealt(town))).toBe(true);
    expect(texts(town).at(-1)).toMatch(/finds no one left/);
    expect(everything(town)).toEqual(before);
  });

  it('pays the worth of what it buys, and buys no more than its goods cover', () => {
    const value = traderTuning.values;
    const deal = strikeBarter([{ id: 'tool', units: 6 }], [{ id: 'log', units: 100 }]);
    const affords = Math.floor((100 * value.log) / value.tool);
    expect(affords).toBeLessThan(6);
    expect(deal.bought).toEqual([{ id: 'tool', units: affords }]);
    expect(deal.paid).toEqual([{ id: 'log', units: (affords * value.tool) / value.log }]);
    expect(strikeBarter([{ id: 'tool', units: 1 }], [])).toEqual({ bought: [], paid: [] });
  });

  it('spares only what lies above its own needs, and food only when it has plenty', () => {
    const stocks = new Map([
      ['log', 500],
      ['cheese', 500],
      ['wool', traderTuning.keepUnits],
      ['food', 9000],
      ['firewood', 9000],
      ['iron', 100],
    ]);
    const store = { stocks, consumptionPerMonth: new Map([['iron', 100]]) };
    const ids = (foodToSpare: boolean): string[] =>
      surplusOf({ ...store, foodToSpare }, new Set())
        .map((l) => l.id)
        .sort();
    expect(ids(false)).toEqual(['log']);
    expect(ids(true)).toEqual(['cheese', 'log']);
    expect(surplusOf({ ...store, foodToSpare: true }, new Set(['log'])).map((l) => l.id)).toEqual(['cheese']);
  });

  it('never offers what the town burns or eats itself, whatever a trader would give for it', () => {
    const { values } = traderTuning;
    const store = {
      stocks: new Map([
        ['log', 500],
        ['firewood', 9000],
        ['food', 9000],
      ]),
      consumptionPerMonth: new Map<string, number>(),
      foodToSpare: true,
    };
    Object.assign(values, { firewood: 5, food: 5 });
    try {
      expect(surplusOf(store, new Set()).map((l) => l.id)).toEqual(['log']);
    } finally {
      delete values.firewood;
      delete values.food;
    }
    expect(GOODS.filter((id) => !isBarterable(id))).toEqual(['firewood', FOOD_POOL]);
  });

  it('names goods and beasts as people do', () => {
    expect(
      lotsText([
        { id: 'tool', units: 1 },
        { id: 'sheep', units: 2 },
        { id: 'grain', units: 40 },
      ]),
    ).toBe('1 tool, 2 sheep and 40 kg of grain');
    expect(
      lotsText([
        { id: 'log', units: 3 },
        { id: 'chicken', units: 4 },
      ]),
    ).toBe('3 logs and 4 chickens');
  });

  it('gives every ware a worth', () => {
    const { seeds, rareTools } = traderTuning.wares;
    for (const id of [...SPECIES, seeds.item, rareTools.item]) expect(traderTuning.values[id]).toBeGreaterThan(0);
  });
});

describe('a save made while the trader is in town', () => {
  it('goes on with the same visit, the same bargain and the same visits after it', () => {
    const town = townWithPost();
    town.economy.putBack('log', 1000);
    awaitTrader(town);
    passTime(town, 30);
    const loaded = new Settlement(42, map);
    loaded.setState(structuredClone(town.saveState()));
    expect(traderOf(loaded).seen()).toEqual(traderOf(town).seen());
    for (const t of [town, loaded]) passTime(t, 12 * MONTH);
    expect(texts(town).length).toBeGreaterThan(2);
    expect(traderOf(loaded).notes()).toEqual(traderOf(town).notes());
    expect(everything(loaded)).toEqual(everything(town));
  });

  it('loads a save from before traders with nobody on the way', () => {
    const town = townWithPost();
    awaitTrader(town);
    traderOf(town).saved.read(undefined)();
    expect(traderOf(town).seen()).toBeNull();
    expect(texts(town)).toEqual([]);
  });

  it('refuses a malformed visit and keeps the one it has', () => {
    const town = townWithPost();
    awaitTrader(town);
    const { saved } = traderOf(town);
    const good = saved.take() as { visit: Record<string, unknown> };
    const seen = traderOf(town).seen();
    for (const broken of [
      { path: [] },
      { path: [[1.5, 2]] },
      { pack: [{ id: 'gold', units: 1 }] },
      { pack: [{ id: 'log', units: -1 }] },
      { enters: NaN },
      { way: 'air' },
    ]) {
      expect(() => saved.read({ ...good, visit: { ...good.visit, ...broken } })).toThrow(/trader\.visit/);
    }
    expect(() => saved.read(null)).toThrow(RangeError);
    expect(traderOf(town).seen()).toEqual(seen);
  });
});
