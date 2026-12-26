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
  pauseAt,
  setSpeed,
  setClockListener,
  workerClock,
} from './handlers.js';
import type { OverlayId, Speed } from '../ui/types.js';
import { renderState, streamPacket } from './render-state.js';
import { save, load } from './save.js';
import { ww } from './state.js';
import { STREAM_ACK, StreamFlow } from './stream-flow.js';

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
  readonly speed?: unknown;
  /** 'setSpeed' only: the id of the unanswered 'pauseAt' it is to run to. */
  readonly toStop?: unknown;
  /** 'init' only: founding settler count (the ?bench= world). */
  readonly settlers?: unknown;
}

/**
 * Dispatch one renderer→worker message and build its reply. Never throws: a
 * failing handler yields `{ type: 'error', id, message }`. Replies:
 *    kind              request              reply fields
 *    'init'            { seed?, settlers? } 'initResult' { ticksPerYear, seed, state }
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
 *    'load'            { bytes }            'loadResult' { seed, tickCount, state }
 *    'setSpeed'        { speed, toStop? }   'speedResult' { speed }, 0 when already held at `toStop`
 *    'pauseAt'         { toTick }           'pausedResult' { tickCount: the tick it is really at }, once the clock has paused
 * While the speed is above 0 the worker also posts unsolicited 'tickResult'
 * messages (no id) as its clock advances the sim (see pacing.ts). The main
 * thread answers each with `{ kind: 'streamAck' }` (no reply); at most
 * STREAM_WINDOW are unacked at once (stream-flow.ts).
 */
export async function handleMessage(data: WorkerRequest | null | undefined): Promise<Record<string, unknown>> {
  const { kind, seed, type, id, bytes, toTick, target, speed, toStop, settlers } = data ?? {};
  const reply = (payload: Record<string, unknown>): Record<string, unknown> => ({ ...payload, id });
  try {
    switch (kind) {
      case 'init': {
        const config = settlers === undefined ? undefined : { settlers };
        const { ticksPerYear } = init(seed as number | undefined, config);
        workerClock.dropStop('a new world began');
        return reply({ type: 'initResult', ticksPerYear, seed, state: streamPacket(true) });
      }
      // init/tick replies are the render stream: full trees first, then
      // per-day diffs (see streamRenderState), with villagers and animals as
      // StreamPacket diffs after the first (full) message of a world.
      // 'renderState' is a plain full state outside the stream.
      case 'tick': {
        const tickCount = tick();
        return reply({ type: 'tickResult', tickCount, state: streamPacket(false) });
      }
      // Headless jump to a date: every tick simulated, then one stream message
      // (tree diff against what the client last received).
      case 'fastForward': {
        const tickCount = fastForward(toTick as number);
        return reply({ type: 'fastForwardResult', tickCount, state: streamPacket(true) });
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
        workerClock.dropStop('a saved world was loaded');
        // The loaded world may have another seed: the client regenerates the
        // terrain from it and takes the full render state (load resets the
        // stream baseline, so this message carries every tree).
        return reply({
          type: 'loadResult',
          seed: ww.worldSeed,
          tickCount: ww.settlement?.getTickCount() ?? 0,
          state: streamPacket(true),
        });
      case 'setSpeed':
        return reply({ type: 'speedResult', speed: setSpeed(speed as Speed, toStop) });
      case 'pauseAt':
        return reply({ type: 'pausedResult', tickCount: await pauseAt(toTick as number, id) });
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
  const flow = startClock((message) => post.call(self, message));
  listen.call(self, 'message', async (e: { data: unknown }): Promise<void> => {
    const data = e.data as WorkerRequest | null | undefined;
    if (data?.kind === STREAM_ACK) {
      flow.acked();
      return;
    }
    post.call(self, await handleMessage(data));
    // A strike changes the town between ticks: show it on a paused map too.
    if (data?.kind === 'triggerDisaster' && ww.settlement) flow.advanced();
  });
  return true;
}


/** How often the worker clock pumps. Each pump runs every tick owed since the
 *  last (see pacing.ts), so this sets stream latency, not sim speed. */
const PUMP_INTERVAL_MS = 16;

/** Run the worker clock: pump it on a timer and post the render stream after
 *  every pump that advanced the sim, while the main thread keeps reading it
 *  (stream-flow.ts). A failing tick pauses the clock and reports the error
 *  instead of looping on it. Returns the stream's flow control. */
function startClock(post: (message: unknown) => void): StreamFlow {
  const flow = new StreamFlow(() => {
    post({ type: 'tickResult', tickCount: ww.settlement?.getTickCount() ?? 0, state: streamPacket(false) });
  });
  setClockListener(() => flow.advanced());
  const pump = (): void => {
    try {
      if (ww.settlement) workerClock.pump();
    } catch (err) {
      workerClock.setSpeed(0);
      workerClock.dropStop('a tick failed');
      post({ type: 'error', message: `worker clock: ${err instanceof Error ? err.message : String(err)}` });
    }
    schedule();
  };
  // unref: under Node (tests attaching a fake bridge) the timer must not keep
  // the process alive. Browsers have no unref and keep the worker running.
  const schedule = (): void => {
    const handle = setTimeout(pump, PUMP_INTERVAL_MS) as unknown as { unref?: () => void };
    handle.unref?.();
  };
  schedule();
  return flow;
}
