/**
 * Coats (BRIEF "Tools and clothing wear out ... Worn clothing gives less
 * warmth", and "In winter, someone without a coat or firewood gets cold, and
 * is seen going home or to a fire"): each villager wears a coat that wears
 * thin with use, walks to storage for a new one, and without one is driven
 * home from work by the cold.
 */
import { describe, expect, it } from 'vitest';
import { Settlement, type WorldState } from '../src/sim/settlement.js';
import { generateWorld } from '../src/sim/worldgen.js';
import { TICKS_PER_DAY } from '../src/sim/config.js';
import { Position } from '../src/sim/position.js';
import { NeedsComponent, Villager } from '../src/sim/villager.js';
import { COAT, startingCoat } from '../src/sim/coats.js';

const SEED = 42;
const world = generateWorld(SEED);
const HOUR = 60;
/** `hour` o'clock on a day in the depth of winter. */
const winterAt = (hour: number): number => 300 * TICKS_PER_DAY + hour * HOUR;

const run = (s: Settlement, ticks: number): void => {
  for (let i = 0; i < ticks; i++) s.tick();
};
const coats = (s: Settlement): number[] => s.getState().clothing!;
const coatsInStore = (s: Settlement): number => s.getBoardKnowledge().stocks.get('clothing') ?? 0;
const coatTrips = (s: Settlement) => s.getState().construction!.hauls.filter((h) => h.typeId === 'clothing');
const villager = (s: Settlement, id: number): Villager =>
  s.agentView().world.getComponent(s.agentView().entityOf(id)!, Villager)!;
const tileOf = (s: Settlement, id: number): { x: number; y: number } => {
  const p = s.agentView().world.getComponent(s.agentView().entityOf(id)!, Position)!;
  return { x: p.x, y: p.y };
};

/** The founders' town moved to `tick`, with well stocked homes, `inStore`
 *  coats in the town store, and villager `id` wearing a coat of `coat(id)`. */
function at(tick: number, inStore: number, coat: (id: number) => number): Settlement {
  const s = new Settlement(SEED, world);
  run(s, 11 * HOUR); // the first fetches set up the stockpile, which gives the camp its chores
  const state = s.getState();
  const stocks = state.economy.stocks.filter(([id]) => id !== 'clothing' && id !== 'firewood');
  stocks.push(['firewood', 500]);
  if (inStore > 0) stocks.push(['clothing', inStore]);
  s.setState({
    ...state,
    tickCount: tick,
    economy: { ...state.economy, stocks },
    homeStocks: state.homeStocks!.map((h) => ({ ...h, foodKg: 50, firewoodKg: 50 })),
    clothing: state.clothing!.map((_, id) => coat(id)),
  });
  return s;
}

describe('a coat wears out with use', () => {
  it('loses condition day by day, faster on a villager who works than on one who does not', () => {
    const s = at(8 * HOUR, 0, () => 1);
    for (let id = 1; id < coats(s).length; id++) villager(s, id).ageYears = 5; // too young for a job
    run(s, 3 * TICKS_PER_DAY);
    expect(villager(s, 0).workplace).not.toBeNull();
    expect(villager(s, 1).workplace).toBeNull();
    const [worker, child] = coats(s).map((c) => 1 - c);
    expect(child).toBeGreaterThan(0);
    expect(worker).toBeGreaterThan(child * 1.5);
  });

  it('wears down to nothing, never below, when the store has no coat to replace it', () => {
    const s = at(8 * HOUR, 0, () => 1e-6);
    run(s, 2 * TICKS_PER_DAY);
    expect(coats(s)).toEqual(coats(s).map(() => 0));
    expect(coatTrips(s)).toEqual([]);
  });

  it('founders arrive in coats of different ages, all still fit to wear', () => {
    const worn = Array.from({ length: 8 }, (_, id) => startingCoat(id));
    expect(new Set(worn).size).toBe(8);
    expect(worn.every((c) => c > COAT.replaceBelow && c <= 1)).toBe(true);
  });
});

describe('a worn-out coat is replaced from the store', () => {
  it('its wearer walks to storage, takes exactly one coat and puts it on there', () => {
    const s = at(8 * HOUR - 1, 5, (id) => (id === 3 ? 0.1 : 1));
    s.tick();
    expect(coatTrips(s)).toHaveLength(1);
    expect(coatTrips(s)[0]).toMatchObject({ hauler: 3, state: 'assigned', quantity: 1 });
    const storage = s.getCampLayout()!.stockpile;
    let last = tileOf(s, 3);
    expect(last).not.toEqual(storage);
    for (let i = 0; i < 200 && coats(s)[3] < 0.5; i++) {
      // Nothing leaves the store before the wearer stands at it.
      if (last.x !== storage.x || last.y !== storage.y) expect(coatsInStore(s)).toBe(5);
      s.tick();
      const now = tileOf(s, 3);
      expect(Math.abs(now.x - last.x) + Math.abs(now.y - last.y)).toBeLessThanOrEqual(1);
      last = now;
    }
    expect(coats(s)[3]).toBe(1);
    expect(last).toEqual(storage);
    expect(coatsInStore(s)).toBe(4);
    expect(villager(s, 3).inventory).toEqual([]);
    // Dressed: it does not come back for another, and daily wear takes none.
    run(s, 2 * TICKS_PER_DAY);
    expect(coatsInStore(s)).toBe(4);
  });

  it('one coat for two takers dresses one of them, and nobody walks for a coat that is not there', () => {
    const s = at(8 * HOUR - 1, 1, (id) => (id < 2 ? 0 : 1));
    s.tick();
    expect(coatTrips(s)).toHaveLength(1);
    run(s, 3 * HOUR);
    expect(coatsInStore(s)).toBe(0);
    expect(coats(s).slice(0, 2).sort()).toEqual([0, 1]);
    expect(coatTrips(s)).toEqual([]);
  });

  it('sends nobody for half a coat, or by night', () => {
    const half = at(8 * HOUR - 1, 0.5, () => 0);
    run(half, 3 * HOUR);
    expect(coatsInStore(half)).toBe(0.5);
    const night = at(22 * HOUR, 8, () => 0);
    run(night, 6 * HOUR);
    expect(coatsInStore(night)).toBe(8);
  });

  it('dresses someone with no place on the map straight from the store, one coat each', () => {
    const s = at(8 * HOUR - 1, 5, (id) => (id === 3 ? 0.1 : 1));
    s.agentView().world.removeComponent(s.agentView().entityOf(3)!, Position);
    s.tick();
    expect(coats(s)[3]).toBe(1);
    expect(coatsInStore(s)).toBe(4);
  });
});

describe('a winter day outdoors', () => {
  /** The lowest warmth anyone reaches between 07:00 and 18:00, all in `coat`. */
  const coldest = (coat: number): number => {
    const s = at(winterAt(7), 0, () => coat);
    let low = 1;
    for (let i = 0; i < 11 * HOUR; i++) {
      s.tick();
      for (const v of s.getVillagers()) low = Math.min(low, v.warmth);
    }
    return low;
  };

  it('chills someone without a coat faster than someone in a good one, a worn coat in between', () => {
    const [bare, worn, good] = [0, 0.5, 1].map(coldest);
    expect(bare).toBeLessThan(worn - 0.05);
    expect(worn).toBeLessThan(good - 0.05);
    expect(good).toBeGreaterThan(0.6);
  });

  /** Of a day, 07:00 to 21:00, with everyone in `coat` and starting out at
   *  `warmth`: who stood warming up at home, and who of those went back to
   *  work after. At winter's end: as cold as its depth, but light until nearly
   *  18:00 (climate.ts dayHours). */
  const workday = (coat: number, warmth = 1): { warmedAtHome: number; backAtWork: number } => {
    const s = at(355 * TICKS_PER_DAY + 7 * HOUR, 0, () => coat);
    for (const [, needs] of s.agentView().world.query(NeedsComponent)) needs.warmth = warmth;
    const warmed = new Set<number>();
    const back = new Set<number>();
    for (let i = 0; i < 14 * HOUR; i++) {
      s.tick();
      for (const v of s.getVillagers()) {
        const id = s.agentView().genealogyOf(v.entity)!;
        const [x, y] = villager(s, id).homeTile;
        const p = tileOf(s, id);
        if (v.currentGoalId === 'warmth' && p.x === x && p.y === y) warmed.add(id);
        if (warmed.has(id) && v.atWork) back.add(id);
      }
    }
    return { warmedAtHome: warmed.size, backAtWork: back.size };
  };

  it('sends a coatless worker home to its fire, warms it there, and lets it go back to work', () => {
    // Warm at dawn, the coatless are chilled by mid-afternoon, and the light
    // goes before they are warm again. Chilled already in the morning, they
    // are back at work the same day.
    expect(workday(0).warmedAtHome).toBeGreaterThan(0);
    const bare = workday(0, 0.7);
    expect(bare.warmedAtHome).toBeGreaterThan(0);
    expect(bare.backAtWork).toBeGreaterThan(0);
    // A good coat, or one half worn, lasts the whole day out.
    expect(workday(1).warmedAtHome).toBe(0);
    expect(workday(0.6).warmedAtHome).toBe(0);
  });

  it('does not chill anyone in the mild seasons, coat or none', () => {
    const s = at(100 * TICKS_PER_DAY + 7 * HOUR, 0, () => 0);
    run(s, 11 * HOUR);
    expect(s.getVillagers().map((v) => v.warmth)).toEqual(s.getVillagers().map(() => 1));
  });
});

describe('save and load', () => {
  it('keeps every coat and a trip under way, and the loaded town runs on the same', () => {
    const s = at(8 * HOUR - 1, 5, (id) => (id === 3 ? 0.1 : 0.8));
    run(s, 2);
    expect(coatTrips(s)).toHaveLength(1);
    const loaded = new Settlement(SEED, world);
    loaded.setState(s.getState());
    expect(coatTrips(loaded)).toEqual(coatTrips(s));
    for (let i = 0; i < 26; i++) {
      run(s, HOUR);
      run(loaded, HOUR);
      expect(coats(loaded)).toEqual(coats(s));
      expect(coatsInStore(loaded)).toBe(coatsInStore(s));
    }
    expect(coats(s)[3]).toBeGreaterThan(0.9);
  });

  it('rejects malformed coats before touching the town', () => {
    const s = at(8 * HOUR, 5, () => 0.5);
    const good = s.getState();
    for (const clothing of [[0.5], good.clothing!.map(() => 2), good.clothing!.map(() => NaN), 'x']) {
      expect(() => s.setState({ ...good, clothing } as WorldState)).toThrow(RangeError);
    }
    expect(s.getState()).toEqual(good);
  });

  it('loads a save from before coats, with everyone in a coat as a newcomer has', () => {
    const s = at(8 * HOUR, 5, () => 0.5);
    const old = { ...s.getState() };
    delete old.clothing;
    const loaded = new Settlement(SEED, world);
    loaded.setState(old);
    expect(coats(loaded)).toEqual(coats(s).map((_, id) => startingCoat(id)));
  });
});
