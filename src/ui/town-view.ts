/**
 * The town view: who holds each job, and every resource's count and history
 * (BRIEF, "What the screen tells you at a glance"). Two providers in the
 * statisticsRegistry; statistics.ts imports this file first, so they open the
 * panel. Read-only.
 */
import { ITEM_TYPES } from '../sim/items.js';
import { colourAt, type Bar, type ResourceRow } from './charts.js';
import { sampleX, townHistory } from './stats-history.js';
import type { ChartData } from './statistics.js';
import { statisticsRegistry, type SimBindings } from './types.js';

const LABOURERS = 'labourers';
/** Labourers are not a trade: drawn apart from the coloured jobs. */
const LABOURER_COLOUR = '#8a8474';

/** Every job, most holders first, then the labourers with none. The bars sum
 *  to the working population. */
function jobsList(sim: SimBindings): ChartData | null {
  const h = townHistory(sim);
  if (!h) return null;
  const jobs = [...h.jobs].sort((a, b) => b.holders - a.holders || a.job.localeCompare(b.job));
  const bars: Bar[] = jobs.map((j, i) => ({ label: j.job, value: j.holders, colour: colourAt(i) }));
  bars.push({ label: LABOURERS, value: h.labourers, colour: LABOURER_COLOUR });
  const working = bars.reduce((n, b) => n + b.value, 0);
  return { kind: 'bar', bars, value: `${working} working age`, subtitle: 'labourers have no job' };
}

/** The town's food pool, which the stocks list beside each food item. */
const FOOD_POOL = 'food';
const CATEGORY_ORDER = ['food', 'fuel', 'material', 'tool', 'clothing'];
/** Every resource in reading order: the food pool, then items by category. */
const RESOURCE_ORDER: readonly string[] = [
  FOOD_POOL,
  ...CATEGORY_ORDER.flatMap((c) => [...ITEM_TYPES.values()].filter((t) => t.category === c).map((t) => t.id)),
];

/** 'driedFood' -> 'dried food'. */
function resourceLabel(id: string): string {
  return id === FOOD_POOL ? 'food store' : id.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);
}

/** Tools and clothing are counted in pieces, everything else in kg (as the HUD). */
function resourceUnit(id: string): string {
  const category = ITEM_TYPES.get(id)?.category;
  return category === 'tool' || category === 'clothing' ? '' : 'kg';
}

/** A count below this would print as "0.0": the crumbs of a used-up stock. */
const SMALLEST_COUNT = 0.05;

/** Each resource the town has tracked, with its stock at every sample. One
 *  that ran out (absent from a sample) keeps its row and reads 0. */
function resourceHistory(sim: SimBindings): ChartData | null {
  const h = townHistory(sim);
  if (!h) return null;
  const tracked = new Set(h.samples.flatMap((s) => Object.keys(s.stocks)));
  const ids = [
    ...RESOURCE_ORDER.filter((id) => tracked.has(id)),
    ...[...tracked].filter((id) => !RESOURCE_ORDER.includes(id)),
  ];
  const resources: ResourceRow[] = ids.map((id) => {
    const points = h.samples.map((s) => ({ x: sampleX(s), y: Math.max(0, s.stocks[id] ?? 0) }));
    const now = points[points.length - 1].y;
    return { id, label: resourceLabel(id), unit: resourceUnit(id), count: now < SMALLEST_COUNT ? 0 : now, points };
  });
  const inStore = resources.filter((r) => r.count > 0).length;
  return {
    kind: 'resources',
    resources,
    value: `${inStore} in store`,
    subtitle: 'stock now, and each month since the founding; every line has its own scale from 0',
  };
}

statisticsRegistry.registerProvider({ id: 'resources', label: 'Town stores', gather: resourceHistory });
statisticsRegistry.registerProvider({ id: 'jobs', label: 'Jobs', gather: jobsList });
