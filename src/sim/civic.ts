/**
 * The brief's civic buildings (BRIEF Construction, care and community / other):
 * town board, burial ground, school, chapel (gathering hall) and bridge.
 *
 * The council orders them (src/sim/council.ts, civic demand); builders put them
 * up like any other site (src/sim/construction.ts). This system is what they do
 * once standing (active or damaged), stepped once per game day:
 *
 *  - town board: posts stock levels; every living villager learns them as
 *    'town-board' facts (BRIEF: agents know what is posted at the town board);
 *  - burial ground: the dead are buried; while the town has dead and no burial
 *    ground, the living mourn (BRIEF: a missing burial ground lowers mood);
 *  - school: children of school age become educated (BRIEF: educated adults
 *    work faster; construction reads EducationComponent);
 *  - chapel: the town gathers every few days (a 'gathering' mood event) and
 *    villagers who meet count as meeting at a gathering place;
 *  - bridge: its water tile becomes walkable (BRIEF: river impassable without a
 *    bridge), closed again if the bridge is lost.
 *
 * Tuning: data/sim.json `civic`. Deterministic: plain queries in entity order.
 */
import simData from '../../data/sim.json';
import type { SimCivic } from '../../data/sim.d.js';
import type { World } from './ecs.js';
import { Building } from './building.js';
import { Position } from './position.js';
import { Villager } from './villager.js';
import { KnowledgeComponent, tell } from './knowledge.js';
import { GraveComponent } from './lifecycle.js';
import { EducationComponent, type SkillSocialSystem } from './skills-social.js';

export const civicTuning = (simData as unknown as { civic: SimCivic }).civic;
const CHILD_MAX_YEARS: number = simData.lifecycle.childMaxYears;

/** Building type ids of the brief's civic buildings (all in data/sim.json). */
export const CIVIC_TYPES = ['townBoard', 'burialGround', 'school', 'chapel', 'bridge'] as const;
export type CivicType = (typeof CIVIC_TYPES)[number];

/** States in which a building does its job (the settlement's working states). */
const STANDING: ReadonlySet<string> = new Set(['active', 'damaged']);

/** What a civic day needs from the settlement. */
export interface CivicDay {
  readonly tick: number;
  /** Game day number (gatherings fall on multiples of the interval). */
  readonly day: number;
  /** The stocks the town board posts. */
  readonly stocks: ReadonlyMap<string, number>;
  /** Villagers who have died in this town. */
  readonly dead: number;
}

/** Opens (true) or closes (false) a water tile to walking. */
export type OpenTile = (x: number, y: number, walkable: boolean) => void;

/** Standing buildings per civic type. */
function standingCivic(world: World): Map<string, number> {
  const counts = new Map<string, number>();
  for (const [, b] of world.query(Building)) {
    if (STANDING.has(b.state) && (CIVIC_TYPES as readonly string[]).includes(b.typeId)) {
      counts.set(b.typeId, (counts.get(b.typeId) ?? 0) + 1);
    }
  }
  return counts;
}

/** What the civic buildings set at the last midnight, in a save. */
export interface SavedCivic {
  gathering: boolean;
  missingBurial: boolean;
  /** Bridge tiles open to walking. */
  openTiles: Array<[number, number]>;
}

export class CivicSystem {
  private gathering = false;
  private missingBurial = false;
  /** Bridge tiles ("x,y") currently opened to walking. */
  private readonly open = new Set<string>();

  constructor(
    private readonly skills: SkillSocialSystem,
    private readonly openTile: OpenTile = () => {},
  ) {}

  /** One game day of every standing civic building's effect. */
  onDay(world: World, today: CivicDay): void {
    const standing = standingCivic(world);
    const has = (id: CivicType): boolean => (standing.get(id) ?? 0) > 0;
    const gatherToday = has('chapel') && today.day % civicTuning.gatheringIntervalDays === 0;

    for (const [entity, villager] of world.query(Villager)) {
      if (villager.dead) continue;
      if (has('townBoard')) {
        const knowledge = world.getComponent(entity, KnowledgeComponent);
        if (knowledge) {
          for (const [id, qty] of today.stocks) tell(knowledge, `stock:${id}`, qty, 'town-board', today.tick);
        }
      }
      if (
        has('school') &&
        villager.ageYears >= civicTuning.schoolStartAgeYears &&
        villager.ageYears < CHILD_MAX_YEARS &&
        !world.getComponent(entity, EducationComponent)?.educated
      ) {
        this.skills.educate(world, entity, today.tick);
      }
      if (gatherToday) {
        this.skills.recordEvent(world, entity, today.tick, 'gathering', civicTuning.gatheringMoodIntensity);
      }
    }

    if (has('burialGround')) {
      for (const [, grave] of world.query(GraveComponent)) grave.buried = true;
    }
    this.missingBurial = !has('burialGround') && today.dead >= civicTuning.burialGroundMinDead;
    this.gathering = has('chapel');
    this.syncBridges(world);
  }

  /** Open every standing or ordered bridge's tile, close any whose bridge is
   *  gone. Daily, and at once when a bridge is ordered or a town is loaded:
   *  whoever carries materials onto a tile still closed could not walk off it. */
  syncBridges(world: World): void {
    const want = new Map<string, [number, number]>();
    for (const [entity, b] of world.query(Building)) {
      // An unfinished bridge's tile is open too: builders (and haulers) must
      // stand on the site, and it is water until the bridge is there to walk on.
      if (b.typeId !== 'bridge' || !(STANDING.has(b.state) || b.wantsBuilder())) continue;
      const pos = world.getComponent(entity, Position);
      if (pos) want.set(`${pos.x},${pos.y}`, [pos.x, pos.y]);
    }
    this.setOpenTiles(want);
  }

  /** Open exactly the `want`ed bridge tiles ("x,y" -> tile) and close the rest. */
  private setOpenTiles(want: ReadonlyMap<string, readonly [number, number]>): void {
    for (const key of [...this.open]) {
      if (want.has(key)) continue;
      const [x, y] = key.split(',').map(Number);
      this.open.delete(key);
      this.openTile(x, y, false);
    }
    for (const [key, [x, y]] of want) {
      if (this.open.has(key)) continue;
      this.open.add(key);
      this.openTile(x, y, true);
    }
  }

  /** Names the bridge tiles open now. Nothing else changes where people can
   *  walk, so what was worked out from it holds while this stays the same. */
  crossings(): string {
    return [...this.open].join(' ');
  }

  getState(): SavedCivic {
    return {
      gathering: this.gathering,
      missingBurial: this.missingBurial,
      openTiles: [...this.open].map((key) => key.split(',').map(Number) as [number, number]),
    };
  }

  setState(saved: SavedCivic): void {
    this.gathering = saved.gathering;
    this.missingBurial = saved.missingBurial;
    this.setOpenTiles(new Map(saved.openTiles.map((tile) => [tile.join(','), tile])));
  }

  /** True while a chapel stands: villagers who meet, meet at a gathering place. */
  atGatheringPlace(): boolean {
    return this.gathering;
  }

  /** Mood every living villager loses while the town has dead and no burial ground. */
  burialMoodPenalty(): number {
    return this.missingBurial ? civicTuning.missingBurialMoodPenalty : 0;
  }
}

/** The map slice the bridge search reads. */
export interface WaterMap {
  readonly width: number;
  readonly height: number;
  getTile(x: number, y: number): { readonly terrain: string } | undefined;
}

/**
 * The nearest one-tile water crossing to `camp` (Manhattan distance, at most
 * `maxDistance`): a water tile with dry land on both sides, east-west or
 * north-south. Ties break by lower y, then lower x. Null when none is in reach.
 */
export function findBridgeSite(
  map: WaterMap,
  camp: { readonly x: number; readonly y: number },
  maxDistance: number,
): { x: number; y: number } | null {
  const isWater = (x: number, y: number): boolean => map.getTile(x, y)?.terrain === 'water';
  const isLand = (x: number, y: number): boolean => {
    const t = map.getTile(x, y);
    return t !== undefined && t.terrain !== 'water';
  };
  let best: { x: number; y: number; d: number } | null = null;
  const y0 = Math.max(0, camp.y - maxDistance);
  const y1 = Math.min(map.height - 1, camp.y + maxDistance);
  for (let y = y0; y <= y1; y++) {
    const reach = maxDistance - Math.abs(y - camp.y);
    const x0 = Math.max(0, camp.x - reach);
    const x1 = Math.min(map.width - 1, camp.x + reach);
    for (let x = x0; x <= x1; x++) {
      if (!isWater(x, y)) continue;
      const crossing = (isLand(x - 1, y) && isLand(x + 1, y)) || (isLand(x, y - 1) && isLand(x, y + 1));
      if (!crossing) continue;
      const d = Math.abs(x - camp.x) + Math.abs(y - camp.y);
      if (!best || d < best.d) best = { x, y, d };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}
