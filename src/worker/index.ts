/**
 * Headless simulation worker entry. The same source runs in a Web Worker
 * (browser) and under Node (tests, `npm run sim`). No DOM. The game it runs is
 * sim/valley.ts, which `npm run balance` runs too.
 *
 * This file is the public API: it re-exports the feature modules and attaches
 * the message bridge when loaded inside a dedicated Web Worker.
 *   lifecycle.ts     init, tick, and the registry of what watches them
 *   handlers.ts      per-message queries and debug commands
 *   render-state.ts  SimRenderState snapshot for the renderer
 *   save.ts          versioned gzipped JSON save/load
 *   save-versions.ts the format's version, and older saves made into one of today
 *   router.ts        renderer↔worker message dispatch
 */
import { attachWorkerBridge } from './router.js';

export type { DisasterEvent } from './state.js';
export { registerSystem, init, tick, type WorkerContext, type WorkerSystem } from './lifecycle.js';
export {
  chronicle,
  villagers,
  villager,
  tile,
  ecologyState,
  animals,
  animal,
  buildings,
  building,
  buildingAt,
  treeAt,
  climateSnapshot,
  triggerDisaster,
  disasterEvents,
  fastForward,
  state,
  yearlyRecords,
  getDeathsByCause,
  ecologyYearlyRecords,
  world,
  getState,
  villagerAgent,
  buildingAgent,
  townEvents,
  statsHistory,
  overlayGrid,
  pauseAt,
  setSpeed,
} from './handlers.js';
export type { TownEvent } from './town-events.js';
export type { StatsHistory, StatsSample } from './observer-stats.js';
export type { OverlayGrid } from './overlay-grids.js';
export type { VillagerAgentDetail, BuildingAgentDetail, NeedBar, DietDetail } from './agent-detail.js';
export { renderState, streamRenderState, villagerPosition, hitVillager, type SimRenderState } from './render-state.js';
export { jsonSerialize, save, load } from './save.js';
export { SAVE_SCHEMA_VERSION } from './save-versions.js';

attachWorkerBridge();
