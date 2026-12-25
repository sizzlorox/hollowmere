/**
 * Narrative town events the genealogy and council logs do not carry with a
 * date: marriages (genealogy keeps the spouse link but not when it formed),
 * natural disasters (with the tile they struck), traders' visits (with the
 * goods both sides gave; kept by sim/systems/trader.ts) and tents struck or
 * pitched (Town.campLog). A WorkerSystem watches the genealogy once per game
 * day and logs each new couple on the day it forms.
 *
 * The marriage log goes into the save file. A save from before it did starts
 * the log again from the loaded couples (they are not re-announced).
 */
import { registerSystem } from './lifecycle.js';
import { ww } from './state.js';
import type { VillagerRecord } from '../sim/genealogy.js';
import { TICKS_PER_DAY } from '../sim/config.js';
import { traderOf } from '../sim/systems/trader.js';
import type { TownNote } from '../sim/town-note.js';

/** One dated town event for the chronicle. `subject` is the villager to
 *  select on click-to-jump; `x`/`y` is where to move the camera. */
export interface TownEvent {
  readonly tick: number;
  readonly kind: 'marriage' | 'disaster' | 'trade' | 'camp';
  readonly text: string;
  readonly subject: number | null;
  readonly x: number | null;
  readonly y: number | null;
}

const marriages: TownEvent[] = [];
/** Genealogy ids already married when last checked. */
const married = new Set<number>();

function genealogy(): ReadonlyArray<VillagerRecord> {
  return (ww.settlement?.getState().genealogy ?? []) as unknown as VillagerRecord[];
}

function resync(): void {
  marriages.length = 0;
  married.clear();
  for (const v of genealogy()) if (v.spouse !== null) married.add(v.id);
}

/** Log every couple that formed since the last check, dated `tick`. */
function logNewMarriages(tick: number): void {
  const records = genealogy();
  for (const v of records) {
    if (v.spouse === null || married.has(v.id)) continue;
    const spouse = records[v.spouse];
    married.add(v.id);
    married.add(v.spouse);
    marriages.push({
      tick,
      kind: 'marriage',
      text: `${v.name} and ${spouse?.name ?? 'a stranger'} are married`,
      subject: v.id,
      x: null,
      y: null,
    });
  }
}

let lastSettlement: unknown = null;
let lastTick = -1;

registerSystem({
  name: 'town-events',
  onInit(ctx): void {
    resync();
    lastSettlement = ww.settlement;
    lastTick = ctx.tick;
  },
  onDay(ctx): void {
    // A load swaps the world without onInit: a new settlement, or a clock that
    // jumped (backwards, or more than a day ahead), means the log belongs to
    // another world.
    if (ww.settlement !== lastSettlement || ctx.tick < lastTick || ctx.tick - lastTick > 2 * TICKS_PER_DAY) {
      resync();
      lastSettlement = ww.settlement;
    }
    lastTick = ctx.tick;
    logNewMarriages(ctx.tick);
  },
  onSave(): SavedMarriages {
    return { log: marriages.map((e) => ({ ...e })), married: [...married] };
  },
  onLoad(saved): void {
    const kept = saved === undefined ? null : readMarriages(saved);
    resync();
    lastSettlement = ww.settlement;
    lastTick = ww.settlement?.getTickCount() ?? -1;
    if (!kept) return;
    marriages.push(...kept.log);
    // Not the couples resync() found: one that formed since the last midnight
    // is still to be announced.
    married.clear();
    for (const id of kept.married) married.add(id);
  },
});

interface SavedMarriages {
  log: TownEvent[];
  /** Genealogy ids already announced as married. */
  married: number[];
}

function readMarriages(saved: unknown): SavedMarriages {
  const { log, married: ids } = (saved ?? {}) as Partial<SavedMarriages>;
  const wellFormed =
    Array.isArray(log) &&
    log.every((e) => Number.isFinite(e?.tick) && e.kind === 'marriage' && typeof e.text === 'string') &&
    Array.isArray(ids) &&
    ids.every(Number.isInteger);
  if (!wellFormed) throw new RangeError('load: the marriage log is malformed');
  return { log: log.map((e) => ({ ...e })), married: ids };
}

/** Lines a town system logged, as events of `kind`. */
const eventsOf = (notes: readonly TownNote[], kind: TownEvent['kind']): TownEvent[] =>
  notes.map((n) => ({ ...n, kind, subject: null }));

/** Marriages, natural disasters, trader visits and the camp's tents, oldest first. */
export function townEvents(): ReadonlyArray<TownEvent> {
  const disasters: TownEvent[] = (ww.settlement?.getDisasterEvents() ?? []).map((d) => ({
    tick: d.tick,
    kind: 'disaster',
    text: d.description,
    subject: null,
    x: d.x,
    y: d.y,
  }));
  const trades = eventsOf(ww.settlement ? traderOf(ww.settlement).notes() : [], 'trade');
  const camp = eventsOf(ww.settlement?.campLog ?? [], 'camp');
  return [...marriages, ...disasters, ...trades, ...camp].sort((a, b) => a.tick - b.tick);
}
