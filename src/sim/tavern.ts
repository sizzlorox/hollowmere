/**
 * The tavern (BRIEF "Comforts and their pull"): what lifts mood and draws
 * people across town at set times.
 *
 * Every evening between `openHour` and `closeHour`, while there is ale in the
 * town store, half the grown-ups (each comes every `everyDays` days) leave
 * work or home and walk to the tavern. They stand outside its front, each on
 * a place of their own, drink one measure of ale out of the store and are the
 * happier for it for a few days (a 'tavern' mood event). Halfway through the
 * evening neighbours talk: they grow closer and swap what they know. Hunger,
 * cold and illness come first (settlement mind motives).
 *
 * Who is invited and where they stand is a pure function of the world and the
 * clock, and who has drunk is in their saved mood events, so a loaded town
 * carries on the evening it was saved in. Tuning: data/sim.json `tavern`.
 */
import simData from '../../data/sim.json';
import type { SimTavern } from '../../data/sim.d.js';
import { TICKS_PER_DAY } from './config.js';
import type { Entity, World } from './ecs.js';
import { Building } from './building.js';
import { Position } from './position.js';
import { Villager } from './villager.js';
import { MindComponent, interrupt } from './mind.js';
import { KnowledgeComponent } from './knowledge.js';
import { MoodComponent, type SkillSocialSystem } from './skills-social.js';

type Pt = [number, number];

export const tavernTuning: SimTavern = (simData as unknown as { tavern: SimTavern }).tavern;
/** The plan action (and goal id) of an evening out. */
export const TAVERN_ACTION = 'drink at the tavern';
export const TAVERN_GOAL = 'tavern';

const OPENS = tavernTuning.openHour * 60;
const CLOSES = tavernTuning.closeHour * 60;
/** When the guests fall to talking. */
const TALK_MINUTE = (OPENS + CLOSES) / 2;
/** Tiles out from the walls that guests stand on. */
const REACH = 2;
/** States a tavern pours in (a damaged one until it is a ruin). */
const STANDING: ReadonlySet<string> = new Set(['active', 'damaged']);

/** True during the tavern's evening hours. */
export function tavernHours(timeOfDay: number): boolean {
  return timeOfDay >= OPENS && timeOfDay < CLOSES;
}

/**
 * Tiles round a tavern at `origin` for its guests, nearest the front first:
 * in the isometric view the building hides what stands north or west of it,
 * so the south and east sides fill up before the back. `free` rejects tiles
 * under buildings, water and the like.
 */
export function tavernSeats(origin: Pt, footprint: readonly { dx: number; dy: number }[], free: (x: number, y: number) => boolean): Pt[] {
  const maxX = origin[0] + Math.max(...footprint.map((f) => f.dx));
  const maxY = origin[1] + Math.max(...footprint.map((f) => f.dy));
  const ranked: Array<{ tile: Pt; rank: number }> = [];
  for (let y = origin[1] - REACH; y <= maxY + REACH; y++) {
    for (let x = origin[0] - REACH; x <= maxX + REACH; x++) {
      const out = Math.max(origin[0] - x, x - maxX, origin[1] - y, y - maxY);
      if (out <= 0 || !free(x, y)) continue;
      const front = x > maxX || y > maxY;
      ranked.push({ tile: [x, y], rank: (front ? 0 : REACH) + out });
    }
  }
  // Array.sort is stable: ties keep the row order above.
  return ranked.sort((a, b) => a.rank - b.rank).map((r) => r.tile);
}

/** What the tavern needs from the settlement. */
export interface TavernTown {
  genealogyOf(entity: Entity): number | undefined;
  walkable(x: number, y: number): boolean;
  aleInStore(): number;
  /** Take `amount` of ale out of the town store. */
  drawAle(amount: number): void;
  /** True while there is no map: nobody travels, everyone is where they mean to be. */
  noTravel(): boolean;
}

export class TavernSystem {
  /** This hour's invited guests and their places; derived, never saved. */
  private seats = new Map<Entity, Pt>();
  /** The tavern those seats are at. */
  private host: Entity | null = null;
  private seatsKey = '';
  private seatsTick = -1;
  /** The world they were seated in: a load brings a new one with other entities. */
  private seatsWorld: World | null = null;

  constructor(
    private readonly skills: SkillSocialSystem,
    private readonly town: TavernTown,
  ) {}

  /** The place `entity` has at the tavern this evening, or null when it is
   *  not invited: closed, no tavern, no ale left for it, or not its turn. */
  seatOf(world: World, entity: Entity, tick: number): Pt | null {
    if (!tavernHours(tick % TICKS_PER_DAY)) return null;
    this.assignSeats(world, tick);
    const seat = this.seats.get(entity);
    if (seat === undefined) return null;
    return this.town.aleInStore() >= tavernTuning.alePerVisit || this.hasDrunk(world, entity, tick) ? seat : null;
  }

  /** True while `entity` spends the evening at its place at the tavern. */
  isGuest(world: World, entity: Entity, tick: number): boolean {
    if (!tavernHours(tick % TICKS_PER_DAY)) return false;
    if (world.getComponent(entity, MindComponent)?.currentGoalId !== TAVERN_GOAL) return false;
    const seat = this.seatOf(world, entity, tick);
    if (seat === null) return false;
    if (this.town.noTravel()) return true;
    const pos = world.getComponent(entity, Position);
    return pos !== undefined && pos.x === seat[0] && pos.y === seat[1];
  }

  /** Whether building `entity` is the tavern with guests at it now. */
  servingAt(world: World, entity: Entity, tick: number): boolean {
    if (world.getComponent(entity, Building)?.typeId !== 'tavern' || !tavernHours(tick % TICKS_PER_DAY)) return false;
    this.assignSeats(world, tick);
    return entity === this.host && [...this.seats.keys()].some((guest) => this.isGuest(world, guest, tick));
  }

  /** What the tavern is doing now, in one line for the inspector. */
  activity(world: World, tick: number): string {
    if (!tavernHours(tick % TICKS_PER_DAY)) {
      return this.town.aleInStore() < tavernTuning.alePerVisit ? 'out of ale' : `opens at ${tavernTuning.openHour}:00`;
    }
    this.assignSeats(world, tick);
    const guests = [...this.seats.keys()].filter((entity) => this.isGuest(world, entity, tick)).length;
    if (guests > 0) return `pouring ale for ${guests} guest${guests === 1 ? '' : 's'}`;
    return this.town.aleInStore() < tavernTuning.alePerVisit ? 'out of ale' : 'open, waiting for guests';
  }

  /** Before the town thinks: opening time calls the evening's guests, closing
   *  time sends them home, without waiting for each one's hourly think. */
  callTime(world: World, tick: number): void {
    const minute = tick % TICKS_PER_DAY;
    if (minute !== OPENS && minute !== CLOSES) return;
    for (const [entity, villager, mind] of world.query(Villager, MindComponent)) {
      if (villager.dead) continue;
      if (minute === CLOSES ? mind.currentGoalId === TAVERN_GOAL : this.seatOf(world, entity, tick) !== null) interrupt(mind);
    }
  }

  /** One minute of the evening: whoever has arrived is served; halfway
   *  through, neighbours talk. */
  tick(world: World, tick: number): void {
    const minute = tick % TICKS_PER_DAY;
    if (!tavernHours(minute)) return;
    this.assignSeats(world, tick);
    const present: Entity[] = [];
    for (const entity of this.seats.keys()) {
      if (!this.isGuest(world, entity, tick)) continue;
      present.push(entity);
      if (this.hasDrunk(world, entity, tick)) continue;
      this.town.drawAle(tavernTuning.alePerVisit);
      this.skills.recordEvent(world, entity, tick, 'tavern', tavernTuning.moodIntensity);
    }
    if (minute !== TALK_MINUTE) return;
    for (let i = 0; i + 1 < present.length; i++) {
      const [a, b] = [present[i], present[i + 1]];
      this.skills.meet(world, a, b, tick, true);
      const [knowA, knowB] = [world.getComponent(a, KnowledgeComponent), world.getComponent(b, KnowledgeComponent)];
      if (knowA && knowB) this.skills.exchangeGossip(knowA, knowB, tick);
    }
  }

  /** Whether `entity` has had its measure this evening. */
  private hasDrunk(world: World, entity: Entity, tick: number): boolean {
    const opened = tick - (tick % TICKS_PER_DAY) + OPENS;
    return world.getComponent(entity, MoodComponent)?.events.some((e) => e.kind === 'tavern' && e.tick >= opened) ?? false;
  }

  /** Seat this evening's guests in genealogy order: entity ids are renumbered
   *  by an old save, which would shuffle a loaded town's places. Worked out
   *  again each hour and whenever a villager or a building comes or goes, or
   *  the tavern falls. */
  private assignSeats(world: World, tick: number): void {
    // Asked for once per guest and more each minute; the town is counted once.
    if (tick === this.seatsTick && world === this.seatsWorld) return;
    this.seatsTick = tick;
    const buildings = [...world.query(Building, Position)];
    const tavern = buildings.find(([, b]) => b.typeId === 'tavern' && STANDING.has(b.state));
    let living = 0;
    let everyone = 0;
    for (const [, v] of world.query(Villager)) {
      everyone++;
      if (!v.dead) living++;
    }
    const key = `${Math.floor(tick / 60)}|${living}/${everyone}|${tavern?.[0] ?? 'none'}/${buildings.length}`;
    if (key === this.seatsKey && world === this.seatsWorld) return;
    this.seatsKey = key;
    this.seatsWorld = world;
    this.seats = new Map();
    this.host = tavern?.[0] ?? null;
    if (!tavern) return;
    const blocked = new Set<string>();
    for (const [, b, pos] of buildings) for (const f of b.footprint) blocked.add(`${pos.x + f.dx},${pos.y + f.dy}`);
    const [, building, at] = tavern;
    const places = tavernSeats([at.x, at.y], building.footprint, (x, y) => !blocked.has(`${x},${y}`) && this.town.walkable(x, y));
    const day = Math.floor(tick / TICKS_PER_DAY);
    const guests: Array<{ entity: Entity; id: number }> = [];
    for (const [entity, v] of world.query(Villager)) {
      if (v.dead || v.ageYears < tavernTuning.minAgeYears) continue;
      const id = this.town.genealogyOf(entity);
      if (id !== undefined && (id + day) % tavernTuning.everyDays === 0) guests.push({ entity, id });
    }
    guests.sort((a, b) => a.id - b.id);
    guests.slice(0, places.length).forEach((g, i) => this.seats.set(g.entity, places[i]));
  }
}
