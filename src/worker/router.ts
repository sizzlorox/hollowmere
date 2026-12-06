import type { DisasterType } from '../sim/disasters.js';
import { init, tick } from './lifecycle.js';
import {
  villagers,
  chronicle,
  disasterEvents,
  yearlyRecords,
  ecologyState,
  climateSnapshot,
  triggerDisaster,
  getDeathsByCause,
  fastForward,
  villagerAgent,
  buildingAgent,
  townEvents,
  statsHistory,
  overlayGrid,
} from './handlers.js';
import type { OverlayId } from '../ui/types.js';
import { renderState, streamRenderState } from './render-state.js';
import { save, load } from './save.js';

/** A request from the renderer. Every request carries an optional `id` that
 *  is echoed on its reply, so the renderer can match requests to responses. */
export interface WorkerRequest {
  readonly kind?: unknown;
  readonly id?: unknown;
  readonly seed?: unknown;
  readonly type?: unknown;
  readonly bytes?: unknown;
  readonly toTick?: unknown;
  readonly target?: unknown;
}

/**
 * Dispatch one renderer→worker message and build its reply. Never throws: a
 * failing handler yields `{ type: 'error', id, message }`. Replies:
 *    kind              request              reply fields
 *    'init'            { seed? }            'initResult' { ticksPerYear, seed, state }
 *    'tick'            {}                   'tickResult' { tickCount, state }
 *    'fastForward'     { toTick }           'fastForwardResult' { tickCount, state }
 *    'renderState'     {}                   'renderStateResult' { state }
 *    'getVillagers'    {}                   'villagersResult' { villagers }
 *    'getVillagerAgent' { target: id }      'villagerAgentResult' { target, agent | null }
 *    'getBuildingDetail' { target: id }     'buildingDetailResult' { target, building | null }
 *    'getTownEvents'   {}                   'townEventsResult' { events }
 *    'getChronicle'    {}                 'chronicleResult' { chronicle }
 *    'getDisasterEvents' {}                 'disasterEventsResult' { events }
 *    'getYearlyRecords' {}                  'yearlyRecordsResult' { records }
 *    'getEcologyState' {}                   'ecologyStateResult' { state }
 *    'getClimateSnapshot' {}                'climateSnapshotResult' { snapshot }
 *    'triggerDisaster' { type }             'disasterResult' { event }
 *    'getDeathsByCause' {}                  'getDeathsByCauseResult' { deathsByCause }
 *    'getStatsHistory' {}                   'statsHistoryResult' { history }
 *    'getOverlayGrid'  { target: OverlayId } 'overlayGridResult' { target, grid }
 *    'save'            {}                   'saveResult' { bytes }
 *    'load'            { bytes }            'loadResult' {}
 */
export async function handleMessage(data: WorkerRequest | null | undefined): Promise<Record<string, unknown>> {
  const { kind, seed, type, id, bytes, toTick, target } = data ?? {};
  const reply = (payload: Record<string, unknown>): Record<string, unknown> => ({ ...payload, id });
  try {
    switch (kind) {
      case 'init': {
        const { ticksPerYear } = init(seed as number | undefined);
        return reply({ type: 'initResult', ticksPerYear, seed, state: streamRenderState() });
      }
      // init/tick replies are the render stream: full trees first, then
      // per-day diffs (see streamRenderState). 'renderState' is a full resync.
      case 'tick': {
        const tickCount = tick();
        return reply({ type: 'tickResult', tickCount, state: streamRenderState() });
      }
      // Headless jump to a date: every tick simulated, then one stream message
      // (tree diff against what the client last received).
      case 'fastForward': {
        const tickCount = fastForward(toTick as number);
        return reply({ type: 'fastForwardResult', tickCount, state: streamRenderState() });
      }
      case 'renderState':
        return reply({ type: 'renderStateResult', state: renderState() });
      case 'getVillagers':
        return reply({ type: 'villagersResult', villagers: villagers() });
      case 'getVillagerAgent':
        return reply({ type: 'villagerAgentResult', target, agent: villagerAgent(target as number) });
      case 'getBuildingDetail':
        return reply({ type: 'buildingDetailResult', target, building: buildingAgent(target as number) });
      case 'getTownEvents':
        return reply({ type: 'townEventsResult', events: townEvents() });
      case 'getChronicle':
        return reply({ type: 'chronicleResult', chronicle: chronicle() });
      case 'getDisasterEvents':
        return reply({ type: 'disasterEventsResult', events: disasterEvents() });
      case 'getYearlyRecords':
        return reply({ type: 'yearlyRecordsResult', records: yearlyRecords() });
      case 'getEcologyState':
        return reply({ type: 'ecologyStateResult', state: ecologyState() });
      case 'getClimateSnapshot':
        return reply({ type: 'climateSnapshotResult', snapshot: climateSnapshot() });
      case 'triggerDisaster':
        return reply({ type: 'disasterResult', event: triggerDisaster(type as DisasterType) });
      case 'getDeathsByCause':
        return reply({ type: 'getDeathsByCauseResult', deathsByCause: getDeathsByCause() });
      case 'getStatsHistory':
        return reply({ type: 'statsHistoryResult', history: statsHistory() });
      case 'getOverlayGrid':
        return reply({ type: 'overlayGridResult', target, grid: overlayGrid(target as OverlayId) });
      case 'save':
        return reply({ type: 'saveResult', bytes: await save() });
      case 'load':
        await load(bytes as Uint8Array | ArrayBuffer);
        return reply({ type: 'loadResult' });
      default:
        return reply({ type: 'error', message: `worker: unknown message kind ${String(kind)}` });
    }
  } catch (err) {
    return {
      type: 'error',
      id,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

/** The parts of a dedicated-worker global the bridge needs. */
export interface WorkerGlobalLike {
  postMessage?(message: unknown): void;
  addEventListener?(type: string, listener: (event: { data: unknown }) => void | Promise<void>): void;
}

/** Attach the renderer↔worker message bridge when running inside a dedicated
 *  Web Worker. Returns false (no-op) in Node (tests, `npm run sim`), so the
 *  same source stays usable headless. */
export function attachWorkerBridge(self: WorkerGlobalLike = globalThis as unknown as WorkerGlobalLike): boolean {
  const post = self.postMessage;
  const listen = self.addEventListener;
  if (typeof post !== 'function' || typeof listen !== 'function') return false;
  listen.call(self, 'message', async (e: { data: unknown }): Promise<void> => {
    post.call(self, await handleMessage(e.data as WorkerRequest | null | undefined));
  });
  return true;
}
