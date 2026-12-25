/**
 * The storehouses and cellars at work: on the hour, a finished one is taken
 * into use, and by day a few people carry goods over from the yard. What rots
 * goes to the cellar, out of a storehouse too, then dry goods to the
 * storehouse. Logs and stone stay in the yard until it is nearly full.
 */
import simData from '../../../data/sim.json';
import type { SimStoreKeeping } from '../../../data/sim.d.js';
import { bookedKgOnTheWay } from '../booked-loads.js';
import { DAYS_PER_MONTH } from '../config.js';
import type { StorageKnowledge, TownBoardKnowledge } from '../council.js';
import type { Entity } from '../ecs.js';
import { HaulJob, Hauling, isStoreTrip } from '../haul.js';
import { MindComponent } from '../mind.js';
import { Position } from '../position.js';
import { dayPart } from '../scorer.js';
import { keepsLongerCold, StoreRooms, storageKg, type StoreRoom } from '../store-rooms.js';
import { FOOD_POOL, isColdStore, storedGood, storeToBuild, unitKg } from '../storage.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import { unfinishedBuildingCounts } from '../town-board.js';
import type { SimContext, SimSystem } from '../town-types.js';
import type { Town } from '../town.js';
import { Movement, NeedsComponent, Villager } from '../villager.js';
import { expectedHarvest } from './food.js';

const tuning: SimStoreKeeping = simData.storeKeeping;
const NAME = 'stores';
const YARD_GOODS: ReadonlySet<string> = new Set(tuning.yardGoods);
/** Nobody hungry, thirsty, cold or tired is sent hauling. */
const FIT = 0.5;

/** Put `entity` on the trip it was just given: its old route starts where it
 *  no longer is once the trip is done, and a worker's 'work at job' step ended
 *  on arrival. It drops the route and thinks again after the trip. */
export function leaveForTrip({ world }: Town, entity: Entity): void {
  const move = world.getComponent(entity, Movement);
  if (move) Object.assign(move, new Movement());
  const mind = world.getComponent(entity, MindComponent);
  if (mind) mind.interrupted = true;
}

/** Share of a good that rots in a day of the year, on average. */
function rotPerDay(id: string): number {
  const rates = storedGood(id)?.spoilagePerDay ?? [];
  return rates.length === 0 ? 0 : rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
}

/** Share of a good left after a month out of the cold, and how much more in it. */
const leftAfterMonth = (rot: number): number => (1 - Math.min(1, rot)) ** DAYS_PER_MONTH;
const savedPerMonth = (id: string): number =>
  keepsLongerCold(id) ? leftAfterMonth(rotPerDay(id) * storedGood(id)!.coldStorageMultiplier) - leftAfterMonth(rotPerDay(id)) : 0;

/** `quantity` of the good `id` to go from `source` into `store`. */
interface Load {
  readonly source: Entity;
  readonly store: Entity;
  readonly id: string;
  readonly quantity: number;
}

/** What is on its way into the stores. */
class Underway {
  trips = 0;
  private readonly toStore = new Map<Entity, number>();
  /** Still at its source, but somebody is coming for it. */
  private readonly spokenFor = new Map<string, number>();

  add({ source, store, id, quantity }: Load, waiting: boolean): void {
    this.trips += 1;
    this.toStore.set(store, this.kgTo(store) + quantity * unitKg(id));
    if (waiting) this.spokenFor.set(`${source} ${id}`, this.takenFrom(source, id) + quantity);
  }

  kgTo(store: Entity): number {
    return this.toStore.get(store) ?? 0;
  }

  takenFrom(source: Entity, id: string): number {
    return this.spokenFor.get(`${source} ${id}`) ?? 0;
  }
}

class Stores implements SimSystem {
  readonly name = NAME;
  readonly rooms: StoreRooms;

  constructor(private readonly town: Town) {
    this.rooms = new StoreRooms(town, () => bookedKgOnTheWay(town));
  }

  onTick({ clock }: SimContext): void {
    if (clock.ticks % 60 !== 0) return;
    this.rooms.openAndClose();
    if (this.rooms.rooms().length > 0 && dayPart(clock.dayOfYear, clock.timeOfDay) === 'work') this.sendHaulers();
  }

  private sendHaulers(): void {
    const { town } = this;
    const { world, households } = town;
    const underway = this.underway();
    const most = Math.ceil(town.state.population * tuning.haulerShare);
    if (underway.trips >= most) return;
    const yard = town.ensureTownStockpile();
    const fit = households.walkers().filter((entity) => isFit(world.getComponent(entity, NeedsComponent)));
    while (underway.trips < most) {
      const load = this.nextLoad(yard, underway);
      const carrier = load && households.pickCarrier(fit, world.getComponent(load.source, Position)!);
      if (!load || carrier === null) return;
      const villager = world.getComponent(carrier, Villager)!;
      const quantity = Math.floor(Math.min(load.quantity, (villager.weightLimitKg - villager.carriedWeightKg()) / unitKg(load.id)));
      if (quantity < 1) return;
      const jobEntity = world.createEntity();
      const job = world.addComponent(jobEntity, HaulJob, { sourceEntity: load.source, destEntity: load.store, typeId: load.id, quantity, household: true });
      job.assignedVillager = carrier;
      world.getComponent(carrier, Hauling)!.jobEntity = jobEntity;
      leaveForTrip(town, carrier);
      underway.add({ ...load, quantity }, true);
    }
  }

  private underway(): Underway {
    const { world } = this.town;
    const out = new Underway();
    for (const [, job] of world.query(HaulJob)) {
      if (job.state === 'delivered' || !isStoreTrip(world, job)) continue;
      out.add({ source: job.sourceEntity, store: job.destEntity, id: job.typeId, quantity: job.quantity }, job.state === 'assigned');
    }
    return out;
  }

  /** The goods that gain most from being moved, out of the `yard` or, into the
   *  cold, out of a storehouse, and the store with room for them; null when
   *  nothing waits or the stores are full. */
  private nextLoad(yard: Entity, underway: Underway): Load | null {
    const { rooms } = this;
    const free = ({ entity, stock }: StoreRoom): number => stock.freeCapacityKg() - underway.kgTo(entity);
    const open = rooms.rooms().filter((room) => free(room) >= tuning.minLoadKg);
    /** The first cellar, or storehouse, with room for one more `id`. */
    const roomFor = (id: string, cold: boolean): StoreRoom | undefined =>
      open.find((room) => room.stock.coldStorage === cold && free(room) >= unitKg(id));
    const yardIsFull = rooms.yardFullness() >= tuning.yardFullShare;
    let best: Load | null = null;
    let bestGain = -1;
    for (const source of [yard, ...rooms.rooms().filter(({ stock }) => !stock.coldStorage).map(({ entity }) => entity)]) {
      const shelf = rooms.shelf(source);
      for (const id of [FOOD_POOL, ...this.town.economy.stockIds()]) {
        const cellar = keepsLongerCold(id) ? roomFor(id, true) : undefined;
        const cold = cellar !== undefined;
        if (!cold && (source !== yard || (YARD_GOODS.has(id) && !yardIsFull))) continue;
        const room = cellar ?? roomFor(id, false);
        const waiting = shelf.getStock(id) - underway.takenFrom(source, id);
        const kg = waiting * unitKg(id);
        if (!room || kg < tuning.minLoadKg || waiting < 1) continue;
        // Whatever the cold saves goes first, then the biggest heap.
        const gain = cold ? 1 + savedPerMonth(id) : 1 - 1 / (1 + kg);
        if (gain <= bestGain) continue;
        best = { source, store: room.entity, id, quantity: Math.min(waiting, free(room) / unitKg(id)) };
        bestGain = gain;
      }
    }
    return best;
  }

  board(): Partial<TownBoardKnowledge> {
    return { storage: this.knowledge() };
  }

  private knowledge(): StorageKnowledge {
    const { town, rooms } = this;
    let orderedKg = 0;
    let cellarOrdered = false;
    for (const [typeId, count] of unfinishedBuildingCounts(town)) {
      orderedKg += storageKg(typeId) * count;
      cellarOrdered ||= isColdStore(typeId);
    }
    const storedKg = rooms.storedKg();
    const { leftKg, cropKg } = expectedHarvest(town.buildContext());
    return {
      storedKg,
      capacityKg: rooms.capacityKg(),
      orderedKg,
      expectedKg: Math.max(storedKg, storedKg - town.state.food + leftKg + cropKg),
      cellarSavesKgPerMonth: cellarOrdered ? 0 : this.cellarSavesKgPerMonth(),
    };
  }

  /** Kilograms of food and goods that one more cellar would keep from rotting
   *  in a month, once the cellars there are have taken what they can. */
  private cellarSavesKgPerMonth(): number {
    const { rooms } = this;
    const waiting = [FOOD_POOL, ...this.town.economy.stockIds()]
      .filter(keepsLongerCold)
      .map((id) => ({ kg: (rooms.inBooks(id) - rooms.heldCold(id)) * unitKg(id), saved: savedPerMonth(id) }))
      .sort((a, b) => b.saved - a.saved);
    let present = rooms.rooms().reduce((kg, { stock }) => kg + (stock.coldStorage ? stock.freeCapacityKg() : 0), 0);
    const cellar = storeToBuild(true);
    let further = cellar === undefined ? 0 : storageKg(cellar);
    let savedKg = 0;
    for (const { kg, saved } of waiting) {
      const taken = Math.min(kg, present);
      present -= taken;
      const more = Math.min(kg - taken, further);
      further -= more;
      savedKg += more * saved;
    }
    return savedKg;
  }
}

const isFit = (needs: NeedsComponent | undefined): boolean =>
  needs === undefined || Math.min(needs.hunger, needs.thirst, needs.warmth, needs.rest, needs.health) > FIT;

registerTownSystem({ name: NAME, order: TICK_ORDER.homeStocks + 10, create: (town) => new Stores(town) });

/** The yard, storehouses and cellars of `town`. */
export function storeRoomsOf(town: Town): StoreRooms {
  return (town.systems.named(NAME) as Stores).rooms;
}
