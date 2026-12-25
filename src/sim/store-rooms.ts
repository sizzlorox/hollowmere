/**
 * Where the town's goods lie: out in the yard, or in a storehouse or cellar.
 *
 * The books (the economy's stocks and the food pool) say how much the town
 * has. Each standing storage building holds a `Stockpile` with a part of it;
 * the rest lies in the yard. Together they have a capacity (data/sim.json
 * `storage`). New goods that find no room are not kept; goods the town has
 * already, on somebody's back, keep their room until they are put down.
 *
 * New goods go to the yard and, once that is full, straight to the stores.
 * Haulers carry the yard's goods over by and by (systems/stores.ts). Meals and
 * workshops use up the yard first, where goods rot fastest.
 */
import { Building, buildingType, isStanding } from './building.js';
import type { Entity, Rows, World } from './ecs.js';
import type { FoodStore } from './food-draw.js';
import { remember } from './remember.js';
import { FOOD_POOL, STORAGE, Stockpile, storedGood, unitKg, type GoodsKeeper, type StorageType, type WhenFull } from './storage.js';
import type { Town } from './town.js';

const YARD_KG = STORAGE.stockpileYard.capacityKg;
/** Less than this is a rounding rest, not goods. */
const CRUMB = 1e-9;

/** Whether building type `typeId` stores the town's goods. */
export const isStorage = (typeId: string): boolean => buildingType(typeId).category === 'storage';

/** Kilograms a building of `typeId` can hold; 0 for one that is no store. */
export const storageKg = (typeId: string): number => STORAGE[typeId]?.capacityKg ?? 0;

/** Take the storage building `entity` of `typeId` into use, empty. */
export const openStore = (world: World, entity: Entity, typeId: string): Stockpile =>
  world.addComponent(entity, Stockpile, { type: typeId as StorageType, ...STORAGE[typeId] });

/** A storehouse or cellar and what lies in it. */
export interface StoreRoom {
  readonly entity: Entity;
  readonly stock: Stockpile;
}

/** Whether a good keeps longer in the cold. */
export function keepsLongerCold(id: string): boolean {
  const good = storedGood(id);
  return good !== undefined && good.coldStorageMultiplier < 1 && good.spoilagePerDay.some((rate) => rate > 0);
}

const roomsAmong = remember((stocked: Rows<[Building, Stockpile]>): readonly StoreRoom[] =>
  stocked.filter(([, { typeId }]) => isStorage(typeId)).map(([entity, , stock]) => ({ entity, stock })),
);

export class StoreRooms implements GoodsKeeper {
  private readonly enterItem: (id: string, quantity: number) => void;

  /** @param onTheWayKg what is on people's backs and will be put down here
   *  (booked-loads.ts). */
  constructor(
    private readonly town: Pick<Town, 'world' | 'economy' | 'state'>,
    private readonly onTheWayKg: () => number,
  ) {
    this.enterItem = town.economy.keepIn(this);
  }

  /** The stores in use, in the order they were ordered. */
  rooms(): readonly StoreRoom[] {
    return roomsAmong(this.town.world.query(Building, Stockpile));
  }

  /** Take newly finished stores into use, and give up those fallen to ruin
   *  with what lay in them. */
  openAndClose(): void {
    const { world } = this.town;
    for (const [entity, { typeId, state }] of world.query(Building)) {
      if (!isStorage(typeId)) continue;
      const stock = world.getComponent(entity, Stockpile);
      if (isStanding(state)) {
        if (!stock) openStore(world, entity, typeId);
      } else if (stock) {
        this.destroyContents(entity);
        world.removeComponent(entity, Stockpile);
      }
    }
    for (const id of new Set(this.rooms().flatMap(({ stock }) => [...stock.stacks.keys()]))) this.settle(id);
  }

  /** All that lies in the store `entity` is gone (fire, a fallen roof). */
  destroyContents(entity: Entity): void {
    const stock = this.roomAt(entity)?.stock;
    if (!stock) return;
    for (const [id, { quantity }] of stock.stacks) this.enter(id, -Math.min(quantity, this.inBooks(id)));
    stock.stacks.clear();
  }

  /** Kilograms of goods the town has. */
  storedKg(): number {
    return Math.max(0, this.town.state.food) + this.town.economy.stockWeightKg();
  }

  /** Kilograms the yard and the stores can hold. */
  capacityKg(): number {
    return this.rooms().reduce((kg, { stock }) => kg + stock.capacityKg, YARD_KG);
  }

  freeKg(): number {
    return Math.max(0, this.capacityKg() - this.storedKg() - this.onTheWayKg());
  }

  /** Kilograms lying in the yard. */
  yardKg(): number {
    return this.rooms().reduce((kg, { stock }) => kg - stock.storedWeightKg(), this.storedKg());
  }

  /** Share of the yard's capacity in use. */
  yardFullness(): number {
    return this.yardKg() / YARD_KG;
  }

  held(id: string): number {
    return this.rooms().reduce((sum, { stock }) => sum + quantityIn(stock, id), 0);
  }

  /** How much of `id` lies in cellars. */
  heldCold(id: string): number {
    return this.rooms().reduce((sum, { stock }) => sum + (stock.coldStorage ? quantityIn(stock, id) : 0), 0);
  }

  /** How much of `id` lies in the yard. */
  inYard(id: string): number {
    return Math.max(0, this.inBooks(id) - this.held(id));
  }

  putAway(id: string, quantity: number, whenFull: WhenFull): number {
    const kgEach = unitKg(id);
    if (kgEach <= 0) return 0;
    const kept = whenFull === 'pile' ? quantity : Math.min(quantity, this.freeKg() / kgEach);
    if (kept <= 0) return 0;
    let rest = kept - Math.max(0, YARD_KG - this.yardKg()) / kgEach;
    if (rest > CRUMB) {
      for (const { stock } of this.roomsFor(id)) {
        if (rest <= CRUMB) break;
        rest -= put(stock, id, rest);
      }
    }
    this.enter(id, kept);
    return kept;
  }

  settle(id: string): void {
    let excess = this.held(id) - this.inBooks(id);
    // Out of the storehouses first: what the cellar keeps, it keeps longest.
    for (const { stock } of this.roomsFor(id).reverse()) {
      if (excess <= CRUMB) return;
      excess -= remove(stock, id, excess);
    }
  }

  /** `lost` of `id` rotted away in a store: the books lose it as well. */
  rotted(id: string, lost: number): void {
    this.enter(id, -Math.min(lost, this.inBooks(id)));
  }

  /** What lies at one place, the store `entity` or the yard (no entity, or
   *  any other), for someone who comes to fetch it. */
  shelf(entity?: Entity): FoodStore {
    const stock = entity === undefined ? undefined : this.roomAt(entity)?.stock;
    const getStock = (id: string): number => (stock ? Math.min(quantityIn(stock, id), this.inBooks(id)) : this.inYard(id));
    return {
      getStock,
      withdraw: (id, wanted) => {
        const taken = Math.min(wanted, getStock(id));
        if (!(taken > 0)) return 0;
        if (stock) remove(stock, id, taken);
        this.enter(id, -taken);
        return taken;
      },
    };
  }

  /** Unload `quantity` of `id` carried out of the yard into the store
   *  `entity`; what has no room there (or finds no store) goes back. */
  unload(entity: Entity, id: string, quantity: number): void {
    const stock = this.roomAt(entity)?.stock;
    const shelved = stock ? put(stock, id, quantity) : 0;
    this.enter(id, shelved);
    this.town.economy.putBack(id, quantity - shelved, 'pile');
  }

  private roomAt(entity: Entity): StoreRoom | undefined {
    return this.rooms().find((room) => room.entity === entity);
  }

  /** The stores in the order `id` is put into them: the cold first for what
   *  keeps longer there, last for what does not. */
  private roomsFor(id: string): StoreRoom[] {
    const cold = keepsLongerCold(id);
    return [...this.rooms()].sort((a, b) => Number(b.stock.coldStorage === cold) - Number(a.stock.coldStorage === cold));
  }

  /** How much of `id` the town has. */
  inBooks(id: string): number {
    return id === FOOD_POOL ? Math.max(0, this.town.state.food) : this.town.economy.getStock(id);
  }

  private enter(id: string, quantity: number): void {
    if (id === FOOD_POOL) this.town.state.food = Math.max(0, this.town.state.food + quantity);
    else this.enterItem(id, quantity);
  }
}

const quantityIn = (stock: Stockpile, id: string): number => stock.stacks.get(id)?.quantity ?? 0;

/** Put up to `quantity` of `id` in `stock`; returns how much it had room for. */
function put(stock: Stockpile, id: string, quantity: number): number {
  const fits = Math.min(quantity, stock.freeCapacityKg() / unitKg(id));
  if (!(fits > 0)) return 0;
  const stack = stock.stacks.get(id);
  if (stack) stack.quantity += fits;
  else stock.stacks.set(id, { quantity: fits, spoilageTicks: 0 });
  return fits;
}

/** Take up to `quantity` of `id` out of `stock`; returns how much there was. */
function remove(stock: Stockpile, id: string, quantity: number): number {
  const stack = stock.stacks.get(id);
  if (!stack) return 0;
  const taken = Math.min(quantity, stack.quantity);
  stack.quantity -= taken;
  if (stack.quantity <= CRUMB) stock.stacks.delete(id);
  return taken;
}
