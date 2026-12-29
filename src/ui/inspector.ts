/**
 * Inspector: the built-in detail builders (one per selection kind) and the
 * inspector panel. Villagers show needs bars (hunger with calories and
 * variety, thirst, warmth, rest, health, social, safety, mood), current goal
 * and plan, family tree, memories, relationships, skills, traits, inventory,
 * home/workplace and life history; animals, buildings, tiles and trees show
 * their own state. Watch-only: everything is read through SimBindings.
 */
import type { VillagerRecord } from '../sim/genealogy.js';
import type { Tile } from '../sim/worldgen.js';
import type { HomeStockDetail } from '../worker/agent-detail.js';
import { TICKS_PER_DAY } from '../sim/config.js';
import { goodsName } from '../sim/items.js';
import type { ObserverContext, ObserverSystem } from './observer-context.js';
import { escapeHtml, injectStyle } from './html.js';
import { setHtml } from './morph.js';
import {
  inspectorRegistry,
  SELECTION_ANIMAL,
  SELECTION_BUILDING,
  SELECTION_TILE,
  SELECTION_TREE,
  SELECTION_VILLAGER,
  TREE_SPECIES,
  type AnimalDetail,
  type BuildingDetail,
  type InspectorBuildContext,
  type SimBindings,
  type TileDetail,
  type TreeDetail,
  type VillagerDetail,
} from './types.js';

// ============================================================================
// Detail builders (registered into inspectorRegistry)
// ============================================================================

/**
 * Tick a dead villager died, as the sim recorded it. Only saves from before
 * the sim recorded death ticks lack it: a villager born in town is then dated
 * born tick + days lived; a founder (bornTick is their arrival, ageDays their
 * whole adult age) cannot be dated, so they sit at arrival rather than decades
 * in the future.
 */
export function deathTick(v: VillagerRecord): number {
  if (v.deathTick != null) return v.deathTick;
  const founder = v.mother === null && v.father === null;
  return founder ? v.bornTick : v.bornTick + Math.floor(v.ageDays) * TICKS_PER_DAY;
}

/** A villager's life events in date order: arrival or birth, marriage, children, death. */
export function lifeHistory(
  v: VillagerRecord,
  byId: Map<number, VillagerRecord>,
  sim: Pick<SimBindings, 'townEvents'>,
): VillagerDetail['lifeHistory'] {
  // Founders and migrants arrive as adults (no parents in the genealogy).
  const founder = v.mother === null && v.father === null;
  const events: { tick: number; event: string }[] = [
    // A parentless villager arriving after tick 0 is a migrant (Settlement.admitSettlers).
    founder
      ? { tick: Math.max(0, v.bornTick), event: v.bornTick > 0 ? 'Arrived as a migrant' : 'Arrived with the founders' }
      : { tick: v.bornTick, event: 'Born' },
  ];
  for (const e of sim.townEvents?.() ?? []) {
    if (e.kind !== 'marriage') continue;
    if (e.subject === v.id || (v.spouse !== null && e.subject === v.spouse)) {
      events.push({ tick: e.tick, event: `Married ${byId.get(v.spouse ?? -1)?.name ?? ''}`.trim() });
    }
  }
  for (const id of v.children) {
    const c = byId.get(id);
    if (c) events.push({ tick: c.bornTick, event: `Child ${c.name} born` });
  }
  if (v.dead)
    events.push({
      tick: deathTick(v),
      event: v.causeOfDeath === 'left' ? 'Left the town' : `Died (${v.causeOfDeath ?? 'unknown'})`,
    });
  return events.sort((a, b) => a.tick - b.tick);
}

function buildVillager(v: VillagerRecord, sim: SimBindings): VillagerDetail {
  const byId = new Map<number, VillagerRecord>();
  for (const x of sim.villagers()) byId.set(x.id, x);
  const find = (id: number | null): VillagerRecord | null => (id === null ? null : (byId.get(id) ?? null));
  const agent = sim.villagerAgent?.(v.id) ?? null;
  return {
    id: v.id,
    name: v.name,
    sex: v.sex,
    ageYears: v.ageDays / 360,
    ageDays: v.ageDays,
    dead: v.dead,
    causeOfDeath: v.causeOfDeath ?? null,
    ageAtDeath: v.ageAtDeath,
    bornTick: v.bornTick,
    mother: v.mother,
    father: v.father,
    spouse: v.spouse,
    children: [...v.children],
    familyTree: {
      mother: find(v.mother),
      father: find(v.father),
      spouse: find(v.spouse),
      children: v.children.map((id) => byId.get(id)).filter((c): c is VillagerRecord => !!c),
    },
    lifeHistory: lifeHistory(v, byId, sim),
    needs: agent?.needs ?? null,
    currentGoal: agent?.currentGoal ?? null,
    currentPlan: agent?.plan ?? [],
    agent,
  };
}

function buildTile(t: Tile): TileDetail {
  return {
    x: t.x,
    y: t.y,
    elevation: t.elevation,
    terrain: t.terrain,
    river: t.river,
    lake: t.lake,
    fertility: t.fertility,
    moisture: t.moisture,
    forestDensity: t.forestDensity,
    forestAge: t.forestAge,
    deposit: t.deposit,
    meadow: t.meadow,
    wildFood: t.wildFood,
  };
}

inspectorRegistry.registerHandler({
  kind: SELECTION_VILLAGER,
  build({ selection, sim }: InspectorBuildContext): VillagerDetail | null {
    const v = selection.id === null ? undefined : sim.villager(selection.id);
    return v ? buildVillager(v, sim) : null;
  },
});

inspectorRegistry.registerHandler({
  kind: SELECTION_TILE,
  build({ selection, sim }: InspectorBuildContext): TileDetail | null {
    if (selection.x === null || selection.y === null) return null;
    const t = sim.tile(selection.x, selection.y);
    return t ? buildTile(t) : null;
  },
});

inspectorRegistry.registerHandler({
  kind: SELECTION_ANIMAL,
  build({ selection, sim }: InspectorBuildContext): AnimalDetail | null {
    const a = selection.id === null ? undefined : sim.animal(selection.id);
    if (!a) return null;
    return {
      id: a.id,
      species: a.species,
      count: a.count,
      x: a.x ?? null,
      y: a.y ?? null,
      state: a.state ?? null,
      sex: a.sex ?? null,
      ageDays: a.ageDays ?? null,
      hunger: a.hunger ?? null,
      home: a.homeX !== undefined && a.homeY !== undefined ? { x: a.homeX, y: a.homeY } : null,
    };
  },
});

inspectorRegistry.registerHandler({
  kind: SELECTION_BUILDING,
  build({ selection, sim }: InspectorBuildContext): BuildingDetail | null {
    const b = selection.id === null ? undefined : sim.building(selection.id);
    if (!b) return null;
    return { id: b.id, typeId: b.typeId, x: b.x, y: b.y, live: sim.buildingDetail?.(b.id) ?? null };
  },
});

inspectorRegistry.registerHandler({
  kind: SELECTION_TREE,
  build({ selection, sim }: InspectorBuildContext): TreeDetail | null {
    if (selection.x === null || selection.y === null) return null;
    const t = sim.treeAt(selection.x, selection.y);
    if (!t) return null;
    const tile = sim.tile(t.x, t.y);
    return {
      x: t.x,
      y: t.y,
      species: TREE_SPECIES,
      age: tile ? tile.forestAge : null,
      stage: t.stage,
      stageName: t.stageName,
    };
  },
});

// ============================================================================
// Rendering
// ============================================================================

const pct = (v: number): string => `${Math.round(Math.max(0, Math.min(1, v)) * 100)}%`;
const row = (label: string, value: string): string => `<p><b>${label}:</b> ${value || '—'}</p>`;
const list = (items: readonly string[]): string => items.map(escapeHtml).join(', ') || '—';
const section = (title: string, body: string): string => `<h4>${title}</h4>${body}`;

/** Sections of a villager that fold to their title until the user opens
 *  them: long lists that ran the inspector off the screen (app-day495-work). */
type FoldedSection = 'Family' | 'Skills' | 'Relationships' | 'Memories' | 'Life';

/** A section folded to its title (a <details>), open when the user opened it. */
function fold(title: FoldedSection, body: string, open: ReadonlySet<string>): string {
  return `<details data-section="${title}" data-key="${title}"${open.has(title) ? ' open' : ''}><summary>${title}</summary>${body}</details>`;
}

function bar(label: string, value: number, note = ''): string {
  return [
    `<div class="need" data-need="${label}">`,
    `<span class="need-label">${label}</span>`,
    `<span class="need-bar"><span class="need-fill" style="width:${pct(value)}"></span></span>`,
    `<span class="need-value">${pct(value)}</span>`,
    note ? `<div class="need-note">${note}</div>` : '',
    '</div>',
  ].join('');
}

/** A stock quantity as a person reads it: whole units, one decimal below 10
 *  (stored food spoils in fractions). */
function quantity(q: number): string {
  return Number.isInteger(q) ? String(q) : q >= 10 ? String(Math.round(q)) : q.toFixed(1);
}

/** Less than this reads "0.0". */
const LEAST_SHOWN = 0.05;

/** Work done so far, rounded down. To a tenth of a percent: a load grows
 *  0.83% a tick, so whole percents stood still on every sixth one. */
function workPercent(progress: number): string {
  return `${(Math.floor(progress * 1000) / 10).toFixed(1)}%`;
}

/** A household's own food and firewood, and how many days each lasts it. */
function homeStockRow(s: HomeStockDetail): string {
  const days = (n: number | null): string => (n === null ? '' : ` (${n} ${n === 1 ? 'day' : 'days'})`);
  return row(
    'At home',
    `${s.foodKg.toFixed(1)} kg food${days(s.foodDays)}, ${s.firewoodKg.toFixed(1)} kg firewood${days(s.firewoodDays)}`,
  );
}

/** How good a villager's coat still is. */
function coatText(coat: { readonly condition: number; readonly wornOut: boolean }): string {
  if (coat.condition <= 0) return 'none, needs a new one';
  return `${pct(coat.condition)}${coat.wornOut ? ', worn out, needs a new one' : ''}`;
}

function renderVillager(v: VillagerDetail, open: ReadonlySet<string>): string {
  const a = v.agent;
  const parts = [
    `<h3>${escapeHtml(v.name)}</h3>`,
    `<p>${v.sex}, ${Math.floor(v.ageYears)} years${v.dead ? (v.causeOfDeath === 'left' ? ' — left the town' : ` — deceased (${escapeHtml(v.causeOfDeath ?? 'unknown')})`) : ''}</p>`,
  ];
  if (v.needs) {
    const bars = v.needs
      .filter((n) => n.id !== 'purpose')
      .map((n) =>
        n.id === 'hunger' && a
          ? bar(
              'hunger',
              n.value,
              `${a.diet.caloriesPerDay} kcal/day · store ${a.diet.foodDaysInStore} days + ${a.diet.caloriesInStorePerHead} kcal/head in goods · variety ${a.diet.variety} (${list(a.diet.foods)})`,
            )
          : bar(n.id, n.value),
      );
    parts.push(section('Needs', bars.join('')));
  } else {
    parts.push(section('Needs', `<p>${a ? 'Not tracked for this villager.' : 'Loading…'}</p>`));
  }
  parts.push(row('Goal', escapeHtml(v.currentGoal ?? 'idle')));
  parts.push(
    row(
      'Plan',
      v.currentPlan.map((s, i) => (a && i === a.planStep ? `<u>${escapeHtml(s)}</u>` : escapeHtml(s))).join(' → '),
    ),
  );
  if (a) {
    const doing =
      a.workProgress == null
        ? ''
        : ` · ${escapeHtml(a.siteWork ?? (a.fellingTree ? 'felling a tree' : (a.gathering ?? 'next load')))} ${workPercent(a.workProgress)}`;
    parts.push(row('Home', escapeHtml(a.home ?? 'homeless')) + (a.homeStock ? homeStockRow(a.homeStock) : ''));
    if (a.coat) parts.push(row('Coat', coatText(a.coat)));
    parts.push(row('Work', escapeHtml(a.workplace ?? 'none') + doing));
    const to = a.haulingTo ? ` → ${escapeHtml(a.haulingTo)}` : '';
    const carried =
      a.inventory.map((i) => `${quantity(i.quantity)} ${escapeHtml(i.type)}`).join(', ') +
      (a.inventory.length > 0 ? to : '');
    const making = a.loadInHand ? `${a.loadInHand.made} of ${a.loadInHand.of} ${escapeHtml(a.loadInHand.type)}` : '';
    parts.push(row('Carrying', [carried, making].filter(Boolean).join(', ')));
  }
  const t = v.familyTree;
  parts.push(
    fold(
      'Family',
      row('Mother', escapeHtml(t.mother?.name ?? '')) +
        row('Father', escapeHtml(t.father?.name ?? '')) +
        row('Spouse', escapeHtml(t.spouse?.name ?? '')) +
        row('Children', list(t.children.map((c) => c.name))),
      open,
    ),
  );
  if (a) {
    parts.push(
      fold(
        'Skills',
        row(
          'Skills',
          Object.entries(a.skills)
            .map(([k, s]) => `${k} ${s.toFixed(2)}`)
            .join(', '),
        ) +
          row(
            'Traits',
            Object.entries(a.traits)
              .map(([k, s]) => `${k} ${s.toFixed(2)}`)
              .join(', '),
          ),
        open,
      ),
    );
    parts.push(
      fold(
        'Relationships',
        `<p>${
          a.relationships
            .slice(0, 8)
            .map(
              (r) =>
                `${escapeHtml(r.name)} (${escapeHtml(r.kind)} ${r.affinity >= 0 ? '+' : ''}${r.affinity.toFixed(2)})`,
            )
            .join(', ') || '—'
        }</p>`,
        open,
      ),
    );
    parts.push(
      fold(
        'Memories',
        `<p>${
          a.memories
            .slice(0, 6)
            .map((m) => `day ${Math.floor(m.tick / TICKS_PER_DAY)}: ${escapeHtml(m.text)}`)
            .join('; ') || '—'
        }</p>`,
        open,
      ),
    );
  }
  parts.push(
    fold(
      'Life',
      `<p>${v.lifeHistory.map((e) => `day ${Math.floor(e.tick / TICKS_PER_DAY)}: ${escapeHtml(e.event)}`).join('; ')}</p>`,
      open,
    ),
  );
  return parts.join('');
}

function renderBuilding(b: BuildingDetail): string {
  const l = b.live;
  const parts = [`<h3>${escapeHtml(b.typeId)}</h3>`, row('Position', `(${b.x}, ${b.y})`)];
  if (l) {
    parts.push(
      row('State', escapeHtml(l.state)),
      l.activity ? row('Doing', escapeHtml(l.activity)) : '',
      bar('condition', l.condition),
      l.state === 'under construction' ? bar('progress', l.progress) : '',
      l.homeStock ? homeStockRow(l.homeStock) : '',
      l.storage
        ? bar(
            'full',
            l.storage.storedKg / l.storage.capacityKg,
            `${Math.round(l.storage.storedKg)} of ${l.storage.capacityKg} kg`,
          )
        : '',
      row(
        'Stock',
        l.stock
          .filter((s) => s.quantity >= LEAST_SHOWN)
          .map((s) => `${quantity(s.quantity)} ${escapeHtml(goodsName(s.type))}`)
          .join(', '),
      ),
      row('Workers', list(l.workers.map((w) => w.name))),
      row('Residents', list(l.residents.map((r) => r.name))),
    );
  }
  return parts.join('');
}

function renderAnimal(a: AnimalDetail): string {
  return [
    `<h3>${escapeHtml(a.species)}</h3>`,
    row('State', escapeHtml(a.state ?? '')),
    row('Sex', a.sex ?? ''),
    row('Age', a.ageDays === null ? '' : `${(a.ageDays / 360).toFixed(1)} years`),
    a.hunger === null ? '' : bar('fed', 1 - a.hunger),
    row('Position', a.x === null ? '' : `(${a.x}, ${a.y})`),
    row('Home', a.home ? `(${a.home.x}, ${a.home.y})` : ''),
  ].join('');
}

function renderTile(t: TileDetail): string {
  return [
    `<h3>Tile (${t.x}, ${t.y})</h3>`,
    row('Terrain', `${t.terrain}${t.river ? ', river' : ''}${t.lake ? ', lake' : ''}`),
    bar('fertility', t.fertility),
    bar('moisture', t.moisture),
    bar('forest', t.forestDensity),
    row('Deposits', escapeHtml(String(t.deposit ?? 'none'))),
    row('Elevation', t.elevation.toFixed(2)),
  ].join('');
}

function renderTree(t: TreeDetail): string {
  return [
    `<h3>Tree (${escapeHtml(t.species)})</h3>`,
    row('Stage', `${t.stageName} (${t.stage})`),
    t.age === null ? '' : bar('age', t.age),
    row('Position', `(${t.x}, ${t.y})`),
  ].join('');
}

const RENDERERS: Record<string, (detail: never, open: ReadonlySet<string>) => string> = {
  [SELECTION_VILLAGER]: renderVillager,
  [SELECTION_BUILDING]: renderBuilding,
  [SELECTION_ANIMAL]: renderAnimal,
  [SELECTION_TILE]: renderTile,
  [SELECTION_TREE]: renderTree,
};

/** Inspector detail HTML for the current selection; `open` names the folded
 *  sections the user has unfolded. */
export function inspectorHtml(
  ctx: Pick<ObserverContext, 'sim' | 'selection'>,
  open: ReadonlySet<string> = new Set(),
): string {
  const result = inspectorRegistry.buildDetail(ctx);
  const render = RENDERERS[result.kind];
  if (result.detail && render) return render(result.detail as never, open);
  return '<p>Select a villager, animal, building, tree or tile to inspect.</p>';
}

/** 280 px wide (302 with padding and border) so that on a 1280 px screen it
 *  ends right of the canvas centre region (layout.ts centreRegion) where the
 *  followed villager works; folded sections keep it short. */
const STYLE = `
.shell.inspector{position:fixed;top:62px;right:8px;width:280px;max-height:calc(100% - 78px);overflow:auto;background:rgba(20,18,14,.88);color:#e8e0cc;font:12px/1.35 monospace;padding:6px 10px;border:1px solid #5a4e3a;border-radius:4px;z-index:5}
.shell.inspector:empty{display:none}
.shell.inspector h2{font-size:13px;margin:2px 0 4px}.shell.inspector h3{font-size:14px;margin:4px 0}.shell.inspector h4{margin:6px 0 2px;color:#c9b27c}
.shell.inspector p{margin:2px 0}
.shell.inspector details{margin:3px 0}.shell.inspector summary{cursor:pointer;color:#c9b27c;font-weight:bold}
.need{display:grid;grid-template-columns:70px 1fr 36px;align-items:center;gap:4px;margin:1px 0}
.need-bar{height:8px;background:#3a3328;border-radius:2px;overflow:hidden}.need-fill{display:block;height:100%;background:#7fae5a}
.need-note{grid-column:1/4;color:#a99c80;font-size:11px}
`;

/** Renders the inspector shell and keeps the detail in sync with the selection. */
export class InspectorSystem implements ObserverSystem {
  readonly name = 'inspector';
  onMount(ctx: ObserverContext): void {
    injectStyle('observer-inspector-style', STYLE);
    ctx.renderRegion(
      'inspector',
      '<div class="observer-panel"><h2>Inspector</h2><div class="observer-section" id="observer-inspector-detail"><p>Select a villager or tile to inspect.</p></div></div>',
    );
  }
  render(ctx: ObserverContext): void {
    if (typeof document === 'undefined') return;
    const detail = document.getElementById('observer-inspector-detail');
    if (detail) setHtml(detail, inspectorHtml(ctx, openSections(detail)));
  }
}

/** The folded sections the user unfolded since the last render (the browser
 *  toggles a <details> itself; the next redraw must keep it). */
function openSections(detail: HTMLElement): ReadonlySet<string> {
  const open = new Set<string>();
  if (typeof detail.querySelectorAll !== 'function') return open;
  for (const d of Array.from(detail.querySelectorAll('details[open]'))) {
    const name = d.getAttribute('data-section');
    if (name) open.add(name);
  }
  return open;
}
