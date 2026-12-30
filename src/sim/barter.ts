/**
 * Barter (BRIEF "Trade"): goods against goods, by worth, in whole units. The
 * town buys what it is short of and pays with what it has too much of. What
 * one side gives the other takes: nothing is made or lost on the way.
 *
 * Pure: the caller moves the goods (systems/trader.ts). Worths and limits:
 * data/tuning.ts `trader`.
 */
import simData from '../../data/tuning.js';
import type { SimTrader } from '../../data/sim.d.js';
import { goodsName, ITEM_TYPES, itemType } from './items.js';
import { storedGood } from './storage.js';

export const traderTuning = simData.trader as unknown as SimTrader;

/** So many whole units of one good, or head of one animal. */
export interface Lot {
  readonly id: string;
  readonly units: number;
}

/** A struck bargain: what the town got and what it paid. */
export interface Deal {
  readonly bought: readonly Lot[];
  readonly paid: readonly Lot[];
}

/** Whether the town ever gives `id` away in a barter, at the trading post or
 *  at market. */
export const isBarterable = (id: string): boolean => {
  const good = storedGood(id);
  return good !== undefined && !good.neverBartered;
};

const worthOf = (id: string): number => traderTuning.values[id] ?? 0;
const worth = (lots: readonly Lot[]): number => lots.reduce((sum, l) => sum + l.units * worthOf(l.id), 0);

/**
 * Strike a bargain for `wanted`, most wanted first, paid out of `offered`, in
 * that order. The town buys as many units as its offer covers and pays at
 * least their worth: the last good handed over is not cut, so the trader may
 * come out ahead by less than one unit of it.
 */
export function strikeBarter(wanted: readonly Lot[], offered: readonly Lot[]): Deal {
  let purse = offered.filter((l) => l.units > 0 && worthOf(l.id) > 0);
  const bought: Lot[] = [];
  const paid = new Map<string, number>();
  for (const { id, units } of wanted) {
    const price = worthOf(id);
    if (price <= 0) continue;
    const buys = Math.min(units, Math.floor(worth(purse) / price + 1e-9));
    if (buys <= 0) continue;
    bought.push({ id, units: buys });
    let owed = buys * price;
    purse = purse.map((l) => {
      const gives = owed <= 1e-9 ? 0 : Math.min(l.units, Math.ceil(owed / worthOf(l.id) - 1e-9));
      if (gives > 0) paid.set(l.id, (paid.get(l.id) ?? 0) + gives);
      owed -= gives * worthOf(l.id);
      return { id: l.id, units: l.units - gives };
    });
  }
  return { bought, paid: [...paid].map(([id, units]) => ({ id, units })) };
}

/** What the town's side of a barter is judged by. */
export interface TownStores {
  readonly stocks: ReadonlyMap<string, number>;
  readonly consumptionPerMonth: ReadonlyMap<string, number>;
  /** Whether the town has food enough to give any away. */
  readonly foodToSpare: boolean;
}

/** What the town can spare, the most valuable pile first: whole units above
 *  what it keeps, never what it came to buy. */
export function surplusOf(town: TownStores, buying: ReadonlySet<string>): Lot[] {
  const t = traderTuning;
  const out: Lot[] = [];
  for (const [id, have] of town.stocks) {
    if (!isBarterable(id) || buying.has(id) || worthOf(id) <= 0 || (itemType(id).edible && !town.foodToSpare)) continue;
    const keep = Math.max(t.keepUnits, (town.consumptionPerMonth.get(id) ?? 0) * t.keepMonths);
    const units = Math.floor(Math.min(have - keep, have * t.offerShare));
    if (units > 0) out.push({ id, units });
  }
  return out.sort((a, b) => b.units * worthOf(b.id) - a.units * worthOf(a.id) || (a.id < b.id ? -1 : 1));
}

/** Goods counted by the piece (their id is the word for one); the rest are weighed. */
const COUNTED: ReadonlySet<string> = new Set(['tool', 'plank', 'log', 'hide']);
/** Animals whose plural is not their name. */
const HERD_NAMES: Readonly<Record<string, string>> = { chicken: 'chickens', pig: 'pigs' };

function lotText({ id, units }: Lot): string {
  const weighed = ITEM_TYPES.has(id) && !COUNTED.has(id);
  if (weighed) return `${units} kg of ${goodsName(id)}`;
  return `${units} ${units === 1 ? id : (HERD_NAMES[id] ?? goodsName(id))}`;
}

/** "3 tools, 2 sheep and 40 kg of grain". */
export function lotsText(lots: readonly Lot[]): string {
  const parts = lots.map(lotText);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? 'nothing');
}
