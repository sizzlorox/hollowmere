/**
 * Statistics panel for the Observer UI: real charts (SVG, see charts.ts) of
 * the town over time. BRIEF: population and age pyramid, food by type, stock
 * and forecasts, health, mood, temperature and deaths by cause over time.
 *
 * Data comes from the worker: monthly samples, the council's forecasts and
 * deaths by year (SimBindings.statsHistory), plus the genealogy for the age
 * pyramid and the climate snapshot for today's temperature. Read-only.
 *
 * One chart per registered StatisticsProvider. Providers register into
 * statisticsRegistry (types.ts) at module scope, so a new chart never
 * requires editing this file.
 */

import { registry, type ObserverSystem, type ObserverContext } from './observer.js';
import { statisticsRegistry, type StatisticsProvider, type SimBindings, type StatsSample } from './types.js';
import type { DeathCause } from '../sim/needs.js';
import { ANIMAL_SPECIES } from '../sim/animals.js';
import { escapeHtml, injectStyle } from './html.js';
import { monthIndexDayLabel, monthIndexLabel, yearLabel } from './calendar.js';
import {
  barChart,
  lineChart,
  pyramidChart,
  resourceTable,
  stackedChart,
  type Bar,
  type PyramidRow,
  type ResourceRow,
  type Series,
  type Stack,
} from './charts.js';
import { sampleX, townHistory as history } from './stats-history.js';
import './town-view.js'; // registers first: jobs and stores open the panel

// ---------------------------------------------------------------------------
// Chart payload
// ---------------------------------------------------------------------------

export type ChartKind = 'line' | 'bar' | 'stat' | 'pyramid' | 'stacked' | 'resources';

/** A chart produced by a provider and drawn by the panel. */
export interface StatisticsPayload {
  readonly id: string;
  readonly label: string;
  readonly kind: ChartKind;
  readonly series?: ReadonlyArray<Series>;
  readonly bars?: ReadonlyArray<Bar>;
  readonly rows?: ReadonlyArray<PyramidRow>;
  readonly stacks?: ReadonlyArray<Stack>;
  readonly resources?: ReadonlyArray<ResourceRow>;
  /** Headline value shown next to the title. */
  readonly value?: number | string;
  readonly subtitle?: string;
  /** How the y axis of a line chart reads. */
  readonly unit?: 'number' | 'percent' | 'celsius' | 'kg';
}

/** What a provider returns: the chart without id/label, which the panel adds
 *  from the provider registration. */
export type ChartData = Omit<StatisticsPayload, 'id' | 'label'>;

/** The charts the BRIEF asks for, by provider id. */
export const BRIEF_CHARTS = [
  'population',
  'age-pyramid',
  'food-by-type',
  'stock-forecast',
  'health',
  'mood',
  'temperature',
  'deaths-by-cause',
] as const;

/** Gather every provider's current chart, skipping providers that error or
 *  have no data yet (e.g. before the worker has answered). */
export function gatherAll(sim: SimBindings): StatisticsPayload[] {
  const out: StatisticsPayload[] = [];
  for (const provider of statisticsRegistry.providers) {
    let data: ChartData | null = null;
    try {
      data = provider.gather(sim) as ChartData | null;
    } catch {
      data = null;
    }
    if (!data) continue;
    out.push({ id: provider.id, label: provider.label, ...data });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Built-in chart providers
// ---------------------------------------------------------------------------

/** A one-series line chart of a sample field, or null without history. */
function sampleLine(
  name: string,
  pick: (s: StatsSample) => number | null,
  unit: StatisticsPayload['unit'],
  headline: (y: number) => string | number,
): (sim: SimBindings) => ChartData | null {
  return (sim) => {
    const h = history(sim);
    if (!h) return null;
    const points = h.samples.flatMap((s) => {
      const y = pick(s);
      return y === null ? [] : [{ x: sampleX(s), y }];
    });
    if (points.length === 0) return null;
    return {
      kind: 'line',
      unit,
      series: [{ name, points }],
      value: headline(points[points.length - 1].y),
      subtitle: 'each month since the founding, and today',
    };
  };
}

function provider(id: string, label: string, gather: (sim: SimBindings) => ChartData | null): StatisticsProvider {
  return { id, label, gather };
}

const populationProvider = provider(
  'population',
  'Population',
  sampleLine(
    'population',
    (s) => s.population,
    'number',
    (y) => y,
  ),
);

const AGE_BANDS = ['0-9', '10-19', '20-29', '30-39', '40-49', '50-59', '60-69', '70+'];

/** Living villagers by sex (male left, female right) and decade of age. */
const agePyramidProvider = provider('age-pyramid', 'Age pyramid', (sim) => {
  const rows = AGE_BANDS.map((label) => ({ label, left: 0, right: 0 }));
  let alive = 0;
  for (const v of sim.villagers()) {
    if (v.dead) continue;
    alive++;
    const band = Math.min(AGE_BANDS.length - 1, Math.floor(v.ageDays / 360 / 10));
    if (v.sex === 'male') rows[band].left++;
    else rows[band].right++;
  }
  if (alive === 0) return null;
  return { kind: 'pyramid', rows, value: alive, subtitle: 'living villagers by sex and age' };
});

/** One line per food type the town has held (the store plus each food item
 *  that was ever in stock). */
const foodByTypeProvider = provider('food-by-type', 'Food by type', (sim) => {
  const h = history(sim);
  if (!h) return null;
  const types = [...new Set(h.samples.flatMap((s) => Object.keys(s.foodByType)))].filter(
    (name) => name === 'store' || h.samples.some((s) => (s.foodByType[name] ?? 0) > 0),
  );
  const series = types.map((name) => ({
    name,
    points: h.samples.map((s) => ({ x: sampleX(s), y: s.foodByType[name] ?? 0 })),
  }));
  const last = h.samples[h.samples.length - 1];
  const total = Object.values(last.foodByType).reduce((a, b) => a + b, 0);
  return { kind: 'line', unit: 'kg', series, value: `${Math.round(total)} kg`, subtitle: 'kg in store, by type' };
});

const RISK_COLOUR: Record<string, string> = { none: '#6fc06a', low: '#c0c060', medium: '#e0884a', high: '#e0606a' };

/** Current stock per tracked resource, with the council's projected stock at
 *  its forecast horizon as a marker; coloured by the council's risk rating. */
const stockForecastProvider = provider('stock-forecast', 'Stock and forecasts', (sim) => {
  const h = history(sim);
  if (!h || h.forecasts.length === 0) return null;
  const bars = h.forecasts.map((f) => ({
    label: f.resourceId,
    value: h.stocks[f.resourceId] ?? 0,
    marker: f.projectedStockKg,
    colour: RISK_COLOUR[f.risk],
  }));
  const risky = h.forecasts.filter((f) => f.risk !== 'none').map((f) => `${f.resourceId} ${f.risk}`);
  return {
    kind: 'bar',
    bars,
    value: risky.length ? `${risky.length} at risk` : 'no risk',
    subtitle: `bar: stock now, tick: council forecast; ${risky.length ? `risk: ${risky.join(', ')}` : 'no shortfall forecast'}`,
  };
});

const pct = (v: number | null): number | null => (v === null ? null : v * 100);
const healthProvider = provider(
  'health',
  'Health',
  sampleLine(
    'avg health',
    (s) => pct(s.avgHealth),
    'percent',
    (y) => `${y.toFixed(0)}%`,
  ),
);
const moodProvider = provider(
  'mood',
  'Mood',
  sampleLine(
    'avg mood',
    (s) => pct(s.avgMood),
    'percent',
    (y) => `${y.toFixed(0)}%`,
  ),
);

/** Temperature over time from the monthly samples; headline is today's. */
const temperatureProvider = provider('temperature', 'Temperature', (sim) => {
  const line = sampleLine(
    '°C',
    (s) => s.temperature,
    'celsius',
    (y) => y,
  )(sim);
  const snap = sim.climateSnapshot();
  const now = `${snap.temperature.toFixed(1)} °C`;
  const sub = `season ${snap.season}, day ${snap.dayOfYear}`;
  if (!line) return { kind: 'stat', value: now, subtitle: sub };
  return { ...line, value: now, subtitle: sub };
});

/** Human-readable label for each DeathCause; also the order of causes. */
const DEATH_CAUSE_LABELS: Record<DeathCause, string> = {
  starvation: 'Starvation',
  cold: 'Cold',
  thirst: 'Thirst',
  health: 'Health',
  oldAge: 'Old age',
  infant: 'Infant',
  fire: 'Fire',
  disease: 'Disease',
  famine: 'Famine',
  storm: 'Storm',
  flood: 'Flood',
  wolf: 'Wolf',
  blight: 'Blight',
  livestock: 'Livestock',
  accident: 'Accident',
  other: 'Other',
};

/** Deaths per year, stacked by cause (the year in progress last). */
const deathsByCauseProvider = provider('deaths-by-cause', 'Deaths by cause', (sim) => {
  const h = history(sim);
  const years = h?.deathsByYear ?? [{ year: 0, deaths: sim.getDeathsByCause() }];
  const causes = Object.keys(DEATH_CAUSE_LABELS) as DeathCause[];
  const stacks = years.map((y) => ({
    label: yearLabel(y.year),
    segments: causes.map((c) => ({ name: DEATH_CAUSE_LABELS[c], value: y.deaths[c] ?? 0 })),
  }));
  const total = stacks.reduce((n, s) => n + s.segments.reduce((a, g) => a + g.value, 0), 0);
  return { kind: 'stacked', stacks, value: total, subtitle: total ? 'deaths per year, by cause' : 'no deaths yet' };
});

/** Animals by species from the ecology state; the headline is the total, the
 *  same count as the HUD's animal list. Fish stock is in the subtitle. */
const ecologyProvider = provider('ecology', 'Wildlife', (sim) => {
  const eco = sim.ecologyState();
  const bars = ANIMAL_SPECIES.map((label, i) => ({ label, value: eco.animalPop[i] ?? 0 }));
  const total = bars.reduce((n, b) => n + b.value, 0);
  const fish = eco.fishStock.length ? eco.fishStock.reduce((s, v) => s + v, 0) / eco.fishStock.length : 0;
  return { kind: 'bar', bars, value: total, subtitle: `${total} animals; avg fish stock ${(fish * 100).toFixed(0)}%` };
});

for (const p of [
  populationProvider,
  agePyramidProvider,
  foodByTypeProvider,
  stockForecastProvider,
  healthProvider,
  moodProvider,
  temperatureProvider,
  deathsByCauseProvider,
  ecologyProvider,
]) {
  statisticsRegistry.registerProvider(p);
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const Y_FORMAT: Record<NonNullable<StatisticsPayload['unit']>, ((y: number) => string) | undefined> = {
  number: undefined,
  kg: undefined,
  percent: (y) => `${y.toFixed(0)}%`,
  celsius: (y) => `${y.toFixed(0)}°`,
};

/** Month labels, or day labels while the history spans under a month (the
 *  opening weeks would read "Y1 M1" at both ends). */
function xAxisLabel(series: NonNullable<StatisticsPayload['series']>): (x: number) => string {
  const xs = series.flatMap((s) => s.points.map((p) => p.x));
  const span = xs.length > 0 ? Math.max(...xs) - Math.min(...xs) : 0;
  return span < 1 ? monthIndexDayLabel : monthIndexLabel;
}

function renderChart(p: StatisticsPayload): string {
  switch (p.kind) {
    case 'line':
      return lineChart(p.series ?? [], {
        xLabel: xAxisLabel(p.series ?? []),
        yFormat: p.unit ? Y_FORMAT[p.unit] : undefined,
        zeroBased: p.unit !== 'celsius',
      });
    case 'bar':
      return barChart(p.bars ?? []);
    case 'pyramid':
      return pyramidChart(p.rows ?? []);
    case 'stacked':
      return stackedChart(p.stacks ?? []);
    case 'resources':
      return resourceTable(p.resources ?? []);
    default:
      return `<div class="observer-chart-stat-value">${escapeHtml(String(p.value ?? ''))}</div>`;
  }
}

const STYLE = `
.shell.statistics { position: fixed; left: 460px; bottom: 8px; width: 480px; max-height: 38%; overflow-y: auto; z-index: 5;
  background: rgba(20, 18, 14, 0.9); color: #e8e0cc; font: 12px monospace; border: 1px solid #5a4e3a; border-radius: 4px; }
.shell.statistics:empty { display: none; }
body[data-panel="statistics"] .shell.statistics { left: 8px; right: 340px; width: auto; top: calc(var(--controls-bottom, 112px) + 8px);
  bottom: 8px; max-height: none; z-index: 6; background: rgb(20, 18, 14); }
body[data-panel="statistics"] .shell.overlays, body[data-panel="statistics"] .shell.chronicle { display: none; }
body[data-panel="statistics"] .observer-charts { grid-template-columns: 1fr 1fr 1fr; }
.observer-statistics { padding: 8px 10px; }
.observer-statistics h2 { margin: 0 0 6px; font-size: 13px; }
.observer-charts { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.observer-chart-panel { background: rgba(255, 255, 255, 0.03); padding: 4px 6px; border-radius: 3px; }
.observer-chart-title { margin: 0; font-size: 12px; color: #e8b04a; display: flex; justify-content: space-between; }
.observer-chart-title span { color: #e6dcc0; }
.observer-chart-sub { color: #9a9078; font-size: 10px; }
.observer-chart-legend { display: flex; flex-wrap: wrap; gap: 2px 8px; font-size: 10px; }
.observer-chart-key i { display: inline-block; width: 8px; height: 8px; margin-right: 3px; }
#observer-chart-resources { grid-column: span 2; }
.observer-resources { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 14px; margin: 3px 0; }
.observer-resource { display: grid; grid-template-columns: 74px 1fr 56px; gap: 6px; align-items: center; font-size: 11px; line-height: 16px; }
.observer-resource svg { display: block; width: 100%; height: 12px; }
.observer-resource b { text-align: right; font-weight: normal; }
.observer-chart-stat-value { font-size: 20px; padding: 10px 0; }
`;

/** The complete statistics panel HTML for the given sim bindings. */
export function renderStatisticsShell(sim: SimBindings): string {
  const panels = gatherAll(sim)
    .map(
      (p) => `
    <div class="observer-chart-panel" id="observer-chart-${escapeHtml(p.id)}">
      <h3 class="observer-chart-title">${escapeHtml(p.label)}<span>${escapeHtml(String(p.value ?? ''))}</span></h3>
      ${renderChart(p)}
      ${p.subtitle ? `<div class="observer-chart-sub">${escapeHtml(p.subtitle)}</div>` : ''}
    </div>`,
    )
    .join('');
  return `
    <div class="observer-panel observer-statistics" aria-label="Statistics">
      <h2>Statistics</h2>
      <div class="observer-charts">${panels || '<div class="observer-no-data">no data available yet</div>'}</div>
    </div>
  `.trim();
}

/** Renders the statistics panel into the 'statistics' region on mount and
 *  on every render tick, so the charts follow the live sim. */
class StatisticsSystem implements ObserverSystem {
  readonly name = 'statistics';

  onMount(ctx: ObserverContext): void {
    injectStyle('observer-statistics-style', STYLE);
    ctx.renderRegion('statistics', renderStatisticsShell(ctx.sim));
  }

  render(ctx: ObserverContext): void {
    ctx.renderRegion('statistics', renderStatisticsShell(ctx.sim));
  }
}

registry.registerSystem(new StatisticsSystem());

export { StatisticsSystem };
