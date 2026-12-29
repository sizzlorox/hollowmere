/**
 * Buildings: entities with a footprint, a state machine, and a condition.
 *
 * States: planned -> cleared -> materials delivered -> under construction ->
 * active -> damaged -> abandoned -> ruin.
 *
 * Builders haul materials to the site (via `HaulJob`/`HaulSystem`) and then
 * work on the site; progress depends on builder skill and weather (no building
 * in deep winter, slower in rain). Condition decays while active and builders
 * repair damaged buildings.
 *
 * All tuning (material requirements, labour, decay) lives in `data/sim.json`
 * (`buildings`), never hard-coded, so balancing needs no code change.
 *
 * Deterministic: pure lookups over the loaded data table, plain arithmetic.
 */

import { ITEM_TYPES } from './items.js';
import simData from '../../data/sim.json';
import type { SimBuildingType } from '../../data/sim.d.js';
import type { DisasterEffect } from './disasters.js';
export type BuildingState =
  'planned' | 'cleared' | 'materials delivered' | 'under construction' | 'active' | 'damaged' | 'abandoned' | 'ruin';

export interface BuildingFootprintTile {
  readonly dx: number;
  readonly dy: number;
}

export interface BuildingType {
  readonly id: string;
  readonly category: string;
  /** typeId -> quantity required to complete the building. */
  readonly materials: ReadonlyMap<string, number>;
  /** Builder ticks at skill 1.0 in clear weather to complete the build. */
  readonly labourTicks: number;
  /** Active condition loss per game day in clear weather. */
  readonly conditionDecayPerDay: number;
  /** Never sited on a road. */
  readonly keepsOffRoads: boolean;
  /** People walk over it: no walls (walkways.ts). */
  readonly openGround: boolean;
  /** Firewood its hearth burns, as a share of a wooden house's. */
  readonly firewoodShare: number;
  /** Its materials are the town's own, taken out of the store (town-projects.ts
   *  payForSite). */
  readonly paidFromStore: boolean;
  readonly footprint: ReadonlyArray<BuildingFootprintTile>;
}

/** How far a saved footprint tile may lie from its building's position. */
const MAX_FOOTPRINT_OFFSET = 64;

/** What is wrong with a saved footprint tile, or undefined for a good one. */
export function savedFootprintProblem(tile: unknown): string | undefined {
  for (const axis of ['dx', 'dy']) {
    const at = (tile as Record<string, unknown> | null | undefined)?.[axis];
    if (!Number.isInteger(at) || Math.abs(at as number) > MAX_FOOTPRINT_OFFSET)
      return `footprint ${axis} is not a whole number within ${MAX_FOOTPRINT_OFFSET} tiles`;
  }
  return undefined;
}

type SimData = typeof simData;

const rawBuildings = (simData as SimData).buildings as unknown as SimBuildingType[];

/** All registered building types, keyed by id. Built once at module load. */
export const BUILDING_TYPES: ReadonlyMap<string, BuildingType> = ((): Map<string, BuildingType> => {
  const map = new Map<string, BuildingType>();
  for (const raw of rawBuildings) {
    const materials = new Map<string, number>();
    for (const [typeId, qty] of Object.entries(raw.materials ?? {})) {
      if (!ITEM_TYPES.has(typeId)) {
        throw new Error(`building: unknown material type "${typeId}" for "${raw.id}"`);
      }
      materials.set(typeId, Number(qty));
    }
    map.set(raw.id, {
      id: raw.id,
      category: raw.category,
      materials,
      labourTicks: raw.labourTicks,
      conditionDecayPerDay: raw.conditionDecayPerDay,
      keepsOffRoads: raw.keepsOffRoads ?? false,
      openGround: raw.openGround ?? false,
      firewoodShare: raw.firewoodShare ?? 1,
      paidFromStore: raw.paidFromStore ?? false,
      footprint: (raw.footprint ?? [{ dx: 0, dy: 0 }]).map((f) => ({ dx: f.dx, dy: f.dy })),
    });
  }
  return map;
})();

/** The building type with the given id, or throws when unknown. */
export function buildingType(id: string): BuildingType {
  const type = BUILDING_TYPES.get(id);
  if (!type) {
    throw new Error(`building: unknown building type "${id}"`);
  }
  return type;
}

/** At or below this condition an active building becomes damaged. */
export const DAMAGE_THRESHOLD = 0.4;
/** The most a building is still worth once fire has been through it. */
export const BURNT_CONDITION = 0.2;

/** Condition at which a decaying abandoned/ruin building is fully collapsed. */
export const RUIN_THRESHOLD = 0;

/** Share of a building's construction materials a repair from condition 0
 *  needs; a repair needs this share scaled by the condition missing. */
export const REPAIR_MATERIAL_SHARE = 0.5;

/** States of a finished building that still does its job: a damaged one works
 *  and shelters until it is repaired or falls to ruin. */
const STANDING: ReadonlySet<string> = new Set<BuildingState>(['active', 'damaged']);

/** Whether a building in `state` stands and works (STANDING). */
export const isStanding = (state: string): boolean => STANDING.has(state);

/** States between the council's order and completion: a builder works there. */
const UNFINISHED_STATES: ReadonlySet<BuildingState> = new Set<BuildingState>([
  'planned',
  'cleared',
  'materials delivered',
  'under construction',
]);

/** Whole units of each material needed to repair a `typeId` building from
 *  `condition` back to 1: REPAIR_MATERIAL_SHARE of its build materials, scaled
 *  by the missing condition, at least 1 of each material it is built from. */
export function repairMaterials(typeId: string, condition: number): Map<string, number> {
  const missing = 1 - Math.min(1, Math.max(0, condition));
  const out = new Map<string, number>();
  for (const [matId, qty] of buildingType(typeId).materials) {
    if (qty <= 0) continue;
    out.set(matId, Math.max(1, Math.ceil(qty * REPAIR_MATERIAL_SHARE * missing)));
  }
  return out;
}

/** A council repair order: what must reach the site pile before builders can
 *  work, and whether it has (the materials are taken into the repair then). */
export interface RepairOrder {
  readonly materials: ReadonlyMap<string, number>;
  stocked: boolean;
}

export interface BuildingProps {
  typeId: string;
  footprint?: BuildingFootprintTile[];
  condition?: number;
  state?: BuildingState;
}

/** A building entity component: footprint, state machine, condition, progress. */
export class Building {
  /** What it is and the ground it covers never change: another type is another
   *  Building, put on the entity with `World.addComponent`, which the world
   *  counts as a change of structure. */
  readonly typeId: string;
  state: BuildingState = 'planned';
  /** Build progress, 0..1, while under construction. */
  progress = 0;
  /** Condition, 0..1. Decays while active; 0 is a ruin. */
  condition = 1;
  /** True once the site has been cleared (planned -> cleared). */
  cleared = false;
  /** True once all required materials are present on the site pile. */
  materialsDelivered = false;
  /** Quantity of each material already consumed into the build. */
  consumed: Map<string, number> = new Map();
  /** The open repair order while damaged and ordered repaired; null otherwise. */
  repair: RepairOrder | null = null;
  readonly footprint: readonly BuildingFootprintTile[];

  constructor(...args: unknown[]) {
    const [source] = args as [BuildingProps | undefined];
    this.typeId = source?.typeId ?? '';
    if (!BUILDING_TYPES.has(this.typeId)) {
      throw new Error(`building: unknown building type "${this.typeId}"`);
    }
    this.footprint = [...(source?.footprint ?? buildingType(this.typeId).footprint)];
    if (source?.condition !== undefined) {
      this.condition = Math.min(1, Math.max(0, source.condition));
    }
    if (source?.state !== undefined) {
      this.state = source.state;
    }
  }

  /** Quantity required of `typeId` (zero when the type is not required). */
  required(typeId: string): number {
    return buildingType(this.typeId).materials.get(typeId) ?? 0;
  }

  /** Open a repair order on a damaged building and return the materials it
   *  needs hauled to the site. Null when the building is not damaged or a
   *  repair is already under way (one order at a time). */
  orderRepair(): ReadonlyMap<string, number> | null {
    if (this.state !== 'damaged' || this.repair !== null) return null;
    const materials = repairMaterials(this.typeId, this.condition);
    this.repair = { materials, stocked: false };
    return materials;
  }

  /** True while a builder has work here: an unfinished site, or a damaged
   *  building with an open repair order. */
  wantsBuilder(): boolean {
    return UNFINISHED_STATES.has(this.state) || (this.state === 'damaged' && this.repair !== null);
  }
  /** How far the builder's work here is, 0..1: the clearing or the build, or
   *  the condition a repair has restored. Null when no builder is wanted. */
  siteProgress(): number | null {
    if (!this.wantsBuilder()) return null;
    return this.state === 'damaged' ? this.condition : this.progress;
  }
  /** Apply a disaster effect to this building. Returns true when the building state changed. */
  applyDisasterEffect(kind: DisasterEffect['kind'], severity: number): boolean {
    if (this.state === 'abandoned' || this.state === 'ruin') return false;

    if (kind === 'burnBuilding') {
      this.state = 'damaged';
      this.condition = Math.min(this.condition, BURNT_CONDITION);
      return true;
    }

    if (kind === 'damageBuilding') {
      this.condition = Math.max(0, this.condition - severity * 0.3);
      if (this.state === 'active' && this.condition <= DAMAGE_THRESHOLD) {
        this.state = 'damaged';
      }
      return true;
    }

    return false;
  }
}
