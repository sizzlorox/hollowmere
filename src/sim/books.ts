/**
 * The town's books: how much it has of every good, the food pool included.
 * The economy keeps them and is the only one to write them; to bring goods in
 * or take them out, ask it (putBack, withdraw). Where the goods lie is
 * store-rooms.ts's business.
 */
import { GOODS, unitKg } from './storage.js';

/** Less than this is a rounding rest, not goods. */
const CRUMB = 1e-9;

export class Books {
  private readonly amounts = new Map<string, number>();

  /** How much of `id` the town has. */
  of(id: string): number {
    return this.amounts.get(id) ?? 0;
  }

  /** The town now has `amount` of `id`. */
  set(id: string, amount: number): void {
    if (amount <= CRUMB) this.amounts.delete(id);
    else this.amounts.set(id, amount);
  }

  /** Every good the town has and how much. */
  all(): ReadonlyMap<string, number> {
    return this.amounts;
  }

  /** Kilograms everything weighs together. Added up in the order of GOODS: a
   *  loaded town, whose goods came in another order, gets the same sum. */
  totalKg(): number {
    let kg = 0;
    for (const id of GOODS) kg += unitKg(id) * this.of(id);
    return kg;
  }
}
