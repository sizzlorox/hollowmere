/**
 * The town's books: how much it has of every good, the food pool included.
 * Every change of an amount is written here. Where the goods lie is
 * store-rooms.ts's business; to bring goods in or take them out, ask the
 * economy (putBack, withdraw), which keeps the two in step.
 */
import { FOOD_POOL, unitKg } from './storage.js';

/** Less than this is a rounding rest, not goods. */
const CRUMB = 1e-9;

export class Books {
  private readonly stocks = new Map<string, number>();
  private pool: { food: number } = { food: 0 };

  /** Count the food pool in `pool` (SimState) from now on. */
  keepPool(pool: { food: number }): void {
    this.pool = pool;
  }

  /** How much of `id` the town has. */
  of(id: string): number {
    return id === FOOD_POOL ? Math.max(0, this.pool.food) : (this.stocks.get(id) ?? 0);
  }

  /** The town now has `amount` of `id`. */
  set(id: string, amount: number): void {
    if (id === FOOD_POOL) this.pool.food = Math.max(0, amount);
    else if (amount <= CRUMB) this.stocks.delete(id);
    else this.stocks.set(id, amount);
  }

  /** Enter `quantity` of `id`: goods come in, or, below zero, gone. */
  enter(id: string, quantity: number): void {
    if (quantity !== 0) this.set(id, this.of(id) + quantity);
  }

  /** Every item in stock and how much; the food pool is no item. */
  items(): ReadonlyMap<string, number> {
    return this.stocks;
  }

  /** Kilograms everything weighs together. */
  totalKg(): number {
    let kg = this.of(FOOD_POOL);
    for (const [id, quantity] of this.stocks) kg += unitKg(id) * quantity;
    return kg;
  }

  /** Only `items` are in stock, as a save lists them. */
  restoreItems(items: Iterable<readonly [string, number]>): void {
    this.stocks.clear();
    for (const [id, quantity] of items) this.stocks.set(id, quantity);
  }
}
