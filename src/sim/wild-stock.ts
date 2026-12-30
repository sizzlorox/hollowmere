/**
 * What lives wild on the map and can be gathered until it runs short (BRIEF
 * Ecology: "over-hunting and over-fishing deplete local stocks"): the fish of
 * each water tile, and the greens and berries of the meadows.
 */
import simData from '../../data/tuning.js';
import type { SimEcology } from '../../data/sim.d.js';
import type { Xoshiro128StarStar } from './rng.js';

/** A stock spread over map tiles, each holding a share (0..1) of its fill. */
export interface WildStock {
  /** How full tile `i` is; 0 where nothing of this kind lives. */
  shareAt(i: number): number;
  /** Take `share` of a fill from tile `i`, down to nothing. */
  take(i: number, share: number): void;
  /** Goes up whenever a tile's share may have changed (as TreeLayer.revision). */
  readonly revision: number;
}

const fishTuning = (simData.ecology as unknown as SimEcology).fish;
/** Growth by season: summer best, winter worst. */
const FISH_SEASON: readonly number[] = [0.7, 1.0, 0.7, 0.4];
/** Stocks never hit zero, which would stop them recovering. */
const FISH_FLOOR = 0.001;

/** The fish of every water tile: logistic growth, losses in winter. */
export class FishWaters implements WildStock {
  revision = 0;
  private stock: Float64Array;
  /** Tile index -> its place in `stock`. */
  private slots = new Map<number, number>();

  constructor(
    private tiles: number[],
    rng: Xoshiro128StarStar,
  ) {
    this.stock = Float64Array.from(tiles, () => 0.5 + 0.3 * rng.nextFloat());
    this.index();
  }

  private index(): void {
    this.slots = new Map(this.tiles.map((tile, slot) => [tile, slot]));
  }

  shareAt(i: number): number {
    const slot = this.slots.get(i);
    return slot === undefined ? 0 : this.stock[slot];
  }

  take(i: number, share: number): void {
    const slot = this.slots.get(i);
    if (slot === undefined) return;
    this.stock[slot] = Math.max(FISH_FLOOR, this.stock[slot] - share);
    this.revision++;
  }

  advanceDay(season: number): void {
    this.revision++;
    const { growthRate, carryingCapacity, winterDepletion } = fishTuning;
    const { stock } = this;
    for (let i = 0; i < stock.length; i++) {
      let s = stock[i];
      s += growthRate * FISH_SEASON[season] * s * (1 - s / carryingCapacity);
      if (season === 3) s -= winterDepletion;
      stock[i] = Math.min(carryingCapacity, Math.max(FISH_FLOOR, s));
    }
  }

  stats(): { fishMin: number; fishMean: number; fishMax: number } {
    if (this.stock.length === 0) return { fishMin: 0, fishMean: NaN, fishMax: 0 };
    let fishMin = 1.0;
    let fishMax = 0.0;
    let sum = 0;
    for (const s of this.stock) {
      fishMin = Math.min(fishMin, s);
      fishMax = Math.max(fishMax, s);
      sum += s;
    }
    return { fishMin, fishMean: sum / this.stock.length, fishMax };
  }

  getState(): { fishStock: number[]; waterTileIndices: number[] } {
    return { fishStock: Array.from(this.stock), waterTileIndices: [...this.tiles] };
  }

  /** Take over a save's fish, checked by the caller (parseFish). */
  restore(stock: Float64Array, tiles: number[]): void {
    this.stock = stock;
    this.tiles = tiles;
    this.index();
    this.revision++;
  }
}

/** Greens, roots and berries: every tile starts full, and what is picked
 *  grows back a little each day outside winter. Only picked tiles are kept. */
export class WildGreens implements WildStock {
  revision = 0;
  /** Tile index -> share picked, not yet grown back. */
  private picked = new Map<number, number>();

  constructor(private readonly regrowPerDay: number) {}

  shareAt(i: number): number {
    return 1 - (this.picked.get(i) ?? 0);
  }

  take(i: number, share: number): void {
    if (!(share > 0)) return;
    this.picked.set(i, Math.min(1, (this.picked.get(i) ?? 0) + share));
    this.revision++;
  }

  advanceDay(season: number): void {
    if (season === 3) return;
    this.revision++;
    for (const [i, share] of this.picked) {
      if (share <= this.regrowPerDay) this.picked.delete(i);
      else this.picked.set(i, share - this.regrowPerDay);
    }
  }

  getState(): Array<[number, number]> {
    return [...this.picked];
  }

  /** Take over saved tiles, checked by the caller. */
  restore(picked: ReadonlyArray<readonly [number, number]>): void {
    this.picked = new Map(picked);
    this.revision++;
  }
}
