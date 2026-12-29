/**
 * Chronicle: the narrative event log (births, deaths, marriages, council
 * decisions, disasters, records) with category filters and click-to-jump.
 * Entries are assembled from the sim bindings on every render; each carries
 * the subject to select and the tile to move the camera to.
 */
import { TICKS_PER_DAY, DAYS_PER_MONTH, MONTHS_PER_YEAR } from '../sim/config.js';
import type { ObserverContext, ObserverSystem } from './observer-context.js';
import { escapeHtml, injectStyle } from './html.js';
import { deathTick } from './inspector.js';
import { dateLabel } from './calendar.js';
import {
  CHRONICLE_CATEGORIES,
  SELECTION_BUILDING,
  SELECTION_VILLAGER,
  TICKS_PER_YEAR,
  type ChronicleCategory,
  type ChronicleFilter,
  type ChronicleViewEntry,
  type SimBindings,
} from './types.js';

const TICKS_PER_MONTH = TICKS_PER_DAY * DAYS_PER_MONTH;

/** Every valid chronicle filter. */
export const CHRONICLE_FILTERS: readonly ChronicleFilter[] = ['all', ...CHRONICLE_CATEGORIES];

function entry(
  tick: number,
  category: ChronicleCategory,
  decision: string,
  place: Partial<Pick<ChronicleViewEntry, 'reasons' | 'subject' | 'x' | 'y'>> = {},
): ChronicleViewEntry {
  return {
    tick,
    year: Math.floor(tick / TICKS_PER_YEAR),
    month: Math.floor(tick / TICKS_PER_MONTH) % MONTHS_PER_YEAR,
    category,
    decision,
    reasons: place.reasons ?? [],
    subject: place.subject ?? null,
    x: place.x ?? null,
    y: place.y ?? null,
  };
}

function villagerEntries(sim: SimBindings): ChronicleViewEntry[] {
  const out: ChronicleViewEntry[] = [];
  const records = sim.villagers();
  for (const v of records) {
    const pos = sim.villagerPosition(v.id);
    const at = { subject: { kind: SELECTION_VILLAGER, id: v.id }, x: pos?.x ?? null, y: pos?.y ?? null };
    // Founders arrive with the cart; only villagers born in town have parents.
    if (v.mother !== null) {
      const mother = records.find((m) => m.id === v.mother);
      out.push(entry(v.bornTick, 'births', `${v.name} is born${mother ? ` to ${mother.name}` : ''}`, at));
    }
    if (v.dead) {
      const end = v.causeOfDeath === 'left' ? 'leaves the town' : `dies (${v.causeOfDeath ?? 'unknown'})`;
      out.push(
        entry(deathTick(v), 'deaths', `${v.name} ${end} aged ${Math.floor(v.ageAtDeath ?? v.ageDays / 360)}`, at),
      );
    }
  }
  return out;
}

function townEventEntries(sim: SimBindings): ChronicleViewEntry[] {
  return (sim.townEvents?.() ?? []).map((e) => {
    if (e.kind === 'marriage') {
      const pos = e.subject === null ? null : sim.villagerPosition(e.subject);
      return entry(e.tick, 'marriages', e.text, {
        subject: e.subject === null ? null : { kind: SELECTION_VILLAGER, id: e.subject },
        x: pos?.x ?? null,
        y: pos?.y ?? null,
      });
    }
    return entry(e.tick, e.kind === 'disaster' ? 'disasters' : e.kind, e.text, { x: e.x, y: e.y });
  });
}

function councilEntries(sim: SimBindings): ChronicleViewEntry[] {
  const decisions = sim.chronicle();
  // Only project decisions point at a building; skip the lookup otherwise.
  const buildings = decisions.some((e) => e.projectId) ? sim.buildings() : [];
  return decisions.map((e) => {
    // A project decision points at what stands on its site now. One from a save
    // that kept no site points at the newest building of its type: some project
    // ids are the type's own ('woodcutter'), some 'build-<type>' or 'rebuild-<type>'.
    const { site } = e;
    const typeId = e.projectId?.replace(/^(build|rebuild)-/, '');
    const isIts = (b: { x: number; y: number; typeId: string }): boolean =>
      site ? b.x === site.x && b.y === site.y : b.typeId === typeId;
    const b = typeId ? [...buildings].reverse().find(isIts) : undefined;
    const at =
      e.villagerId !== undefined
        ? { subject: { kind: SELECTION_VILLAGER, id: e.villagerId }, ...sim.villagerPosition(e.villagerId) }
        : b
          ? { subject: { kind: SELECTION_BUILDING, id: b.id }, x: b.x, y: b.y }
          : { ...site };
    const fold = e.type === 'deferral' ? { foldReasons: true } : {};
    return {
      ...entry(e.tick, 'council', e.decision, { reasons: [...e.reasons], ...at }),
      year: e.year,
      month: e.month,
      ...fold,
    };
  });
}

function recordEntries(sim: SimBindings): ChronicleViewEntry[] {
  const out: ChronicleViewEntry[] = [];
  let peakPop = 0;
  let peakBirths = 0;
  for (const r of sim.yearlyRecords()) {
    // r.year is 1-based (the year just completed): its last minute.
    const tick = r.year * TICKS_PER_YEAR - 1;
    if (r.population > peakPop) {
      if (peakPop > 0) out.push(entry(tick, 'records', `Year ${r.year}: record population of ${r.population}`));
      peakPop = r.population;
    }
    if (r.births > peakBirths) {
      if (peakBirths > 0) out.push(entry(tick, 'records', `Year ${r.year}: record ${r.births} births`));
      peakBirths = r.births;
    }
  }
  return out;
}

/** Every chronicle entry matching `filter`, newest first. */
export function buildChronicleEntries(sim: SimBindings, filter: ChronicleFilter): ChronicleViewEntry[] {
  // townEvents carries the natural disasters (with their tile); the debug
  // menu's spawns live only in the disasterEvents log. List each of those
  // unless townEvents already lists it (same tick and text), so no disaster
  // shows twice and none goes missing.
  const towns = townEventEntries(sim);
  const listed = new Set(towns.filter((e) => e.category === 'disasters').map((e) => `${e.tick}|${e.decision}`));
  const debugDisasters = sim
    .disasterEvents()
    .filter((e) => !listed.has(`${e.tick}|${e.description}`))
    .map((e) => entry(e.tick, 'disasters', e.description, { x: e.x, y: e.y }));
  const all = [...villagerEntries(sim), ...towns, ...councilEntries(sim), ...debugDisasters, ...recordEntries(sim)];
  // Each source lists its entries oldest first; reversed, those of one minute
  // stay newest first through the sort.
  return all
    .filter((e) => filter === 'all' || e.category === filter)
    .reverse()
    .sort((a, b) => b.tick - a.tick);
}

/** What a click on the entry selects (ObserverUI.jumpToEntry), written as the
 *  canvas's data-selection-marker reads it ("villager:4", "tile:90,91");
 *  null when the entry has no place, as for a baby kept at home or the dead. */
export function jumpTarget(e: ChronicleViewEntry): string | null {
  if (e.x === null || e.y === null) return null;
  return e.subject ? `${e.subject.kind}:${e.subject.id}` : `tile:${e.x},${e.y}`;
}

/** How many entries the panel lists (the newest). */
const PANEL_LIMIT = 80;

function renderList(entries: readonly ChronicleViewEntry[]): string {
  if (entries.length === 0) return '<p>No events yet.</p>';
  return entries
    .slice(0, PANEL_LIMIT)
    .map((e, i) => {
      const listed = e.reasons.map((r) => `<div class="chronicle-reason">${escapeHtml(r)}</div>`).join('');
      const reasons =
        e.foldReasons && e.reasons.length > 0
          ? `<details class="chronicle-why"><summary>why (${e.reasons.length})</summary>${listed}</details>`
          : listed;
      const date = dateLabel(e.year, e.month);
      const target = jumpTarget(e);
      const jump = target === null ? '' : ` data-jump="${escapeHtml(target)}"`;
      const key = escapeHtml(`${e.tick}|${e.category}|${e.decision}`);
      return `<div class="chronicle-entry" data-category="${e.category}" data-entry="${i}" data-key="${key}"${jump} role="button" tabindex="0"><span class="chronicle-date">${date}</span> <span class="chronicle-decision">${escapeHtml(e.decision)}</span>${reasons}</div>`;
    })
    .join('');
}

function renderFilters(active: ChronicleFilter): string {
  return CHRONICLE_FILTERS.map(
    (f) => `<button type="button" data-chronicle-filter="${f}" aria-pressed="${f === active}">${f}</button>`,
  ).join('');
}

/** The chronicle panel HTML: filter buttons and the listed entries. */
export function chronicleHtml(filter: ChronicleFilter, entries: readonly ChronicleViewEntry[]): string {
  return [
    '<div class="observer-panel">',
    '<h2>Chronicle</h2>',
    `<div class="observer-section" id="observer-chronicle-filters">${renderFilters(filter)}</div>`,
    `<div class="observer-section" id="observer-chronicle-list">${renderList(entries)}</div>`,
    '</div>',
  ].join('');
}

const STYLE = `
.shell.chronicle{position:fixed;left:8px;bottom:8px;width:420px;max-width:calc(100vw - 38px);max-height:38%;overflow:auto;background:rgba(20,18,14,.88);color:#e8e0cc;font:12px/1.35 monospace;padding:6px 10px;border:1px solid #5a4e3a;border-radius:4px;z-index:5}
.shell.chronicle h2{font-size:13px;margin:2px 0 4px}
.shell.chronicle button{font:11px monospace;margin:0 2px 4px 0;background:#3a3328;color:#e8e0cc;border:1px solid #5a4e3a;border-radius:3px;cursor:pointer}
.shell.chronicle button[aria-pressed=true]{background:#7a6a3e}
.chronicle-entry{padding:2px 0;border-top:1px solid #3a3328;cursor:pointer}.chronicle-entry:hover{background:#2e281f}
.chronicle-date{color:#a99c80}.chronicle-reason{color:#a99c80;padding-left:12px;font-size:11px}
.chronicle-why{display:inline;margin-left:6px}.chronicle-why summary{display:inline;color:#a99c80;font-size:11px;cursor:pointer}.chronicle-why[open]{display:block;margin-left:0}
`;

/** Whether this key press on a focused row opens it, as a click does: a div
 *  with role="button" gets no click from the keyboard by itself. */
export function activatesEntry(evt: { key: string; repeat: boolean; target: unknown }): boolean {
  if (evt.repeat || (evt.key !== 'Enter' && evt.key !== ' ')) return false;
  return (evt.target as Pick<Element, 'hasAttribute'>).hasAttribute('data-entry');
}

/** Delegate filter and entry clicks on #chronicle so they survive re-renders.
 *  An entry click jumps to the entry as it was rendered (`shown`), so entries
 *  arriving between render and click cannot shift the target. */
function wireClicks(ctx: ObserverContext, shown: () => readonly ChronicleViewEntry[]): void {
  if (typeof document === 'undefined') return;
  const container = document.getElementById('chronicle');
  if (!container || typeof container.addEventListener !== 'function') return;
  container.addEventListener('keydown', (evt: KeyboardEvent): void => {
    if (!activatesEntry(evt)) return;
    evt.preventDefault();
    (evt.target as HTMLElement).click();
  });
  container.addEventListener('click', (evt: MouseEvent): void => {
    const target = evt.target as Element;
    const filter = target.closest('[data-chronicle-filter]')?.getAttribute('data-chronicle-filter');
    if (filter) {
      ctx.setChronicleFilter(filter as ChronicleFilter);
      return;
    }
    // Opening a deferral's "why" reads it; it is not a jump.
    if (target.closest('summary')) return;
    const index = target.closest('[data-entry]')?.getAttribute('data-entry');
    if (index === null || index === undefined) return;
    const e = shown()[Number(index)];
    if (e) ctx.jumpToEntry(e);
  });
}

/** Whether #chronicle still holds a rendered panel (no DOM: never). */
function isDrawn(): boolean {
  if (typeof document === 'undefined') return false;
  return document.getElementById('chronicle')?.querySelector?.('.observer-panel') != null;
}

/** Renders the chronicle panel and wires its filter and jump clicks. */
export class ChronicleSystem implements ObserverSystem {
  readonly name = 'chronicle';
  private shown: ChronicleViewEntry[] = [];
  private html = '';
  onMount(ctx: ObserverContext): void {
    injectStyle('observer-chronicle-style', STYLE);
    this.html = '';
    this.render(ctx);
    wireClicks(ctx, () => this.shown);
  }
  render(ctx: ObserverContext): void {
    this.shown = ctx.chronicleEntries().slice(0, PANEL_LIMIT);
    const html = chronicleHtml(ctx.getChronicleFilter(), this.shown);
    // Unchanged entries keep their DOM, so an opened "why" stays open.
    if (html === this.html && isDrawn()) return;
    this.html = html;
    ctx.renderRegion('chronicle', html);
  }
}
