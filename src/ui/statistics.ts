/**
 * Statistics / charts panel for the Observer UI.
 *
 * One chart per registered StatisticsProvider. Each chart is a read-only view
 * of live sim data (yearlyRecords, genealogy age pyramid, deaths by cause,
 * climate snapshot, ecology state) rendered as HTML. No sim mutation happens
 * here.
 *
 * Providers register into statisticsRegistry (types.ts) at module scope, so a
 * new chart never requires editing this file.
 */

import { registry, type ObserverSystem, type ObserverContext } from './observer.js';
import { statisticsRegistry, type StatisticsProvider, type SimBindings } from './types.js';
import { genealogyAnalysis } from '../sim/genealogy.js';
import type { DeathCause } from '../sim/needs.js';
import type { VillagerRecord } from '../sim/genealogy.js';

// ---------------------------------------------------------------------------
// Chart payload
// ---------------------------------------------------------------------------

/** Serialised chart produced by a provider and rendered by the panel. */
export interface StatisticsPayload {
  readonly id: string;
  readonly label: string;
  readonly kind: 'line' | 'bar' | 'stat';
  readonly bars?: ReadonlyArray<{ readonly label: string; readonly value: number }>;
  readonly points?: ReadonlyArray<{ readonly x: string | number; readonly y: number }>;
  readonly value?: number | string;
  readonly subtitle?: string;
}

/** What a provider returns: the chart data without id/label, which the panel
 *  adds from the provider registration. */
export type ChartData = Omit<StatisticsPayload, 'id' | 'label'>;

/** Gather every provider's current payload, skipping providers that error or
 *  report no data yet (e.g. before the worker has initialised). */
export function gatherAll(sim: SimBindings): StatisticsPayload[] {
  const out: StatisticsPayload[] = [];
  for (const provider of statisticsRegistry.providers) {
    let data: ChartData | null = null;
    try {
      data = provider.gather(sim) as ChartData | null;
    } catch {
      // Sim not ready yet (e.g. pre-init worker caches): chart shows no data.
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

const SPECIES = ['rabbit', 'deer', 'boar', 'wolf'];

/** Population over completed years, from yearlyRecords. */
function populationProvider(): StatisticsProvider {
  return {
    id: 'population',
    label: 'Population',
    gather(sim: SimBindings): ChartData | null {
      const records = sim.yearlyRecords();
      if (records.length === 0) return null;
      const last = records[records.length - 1];
      return {
        kind: 'line',
        points: records.map((r) => ({ x: `Y${r.year}`, y: r.population })),
        value: last.population,
        subtitle: `${records.length} years`,
      };
    },
  };
}

/** Age pyramid of living villagers, from genealogy. */
function agePyramidProvider(): StatisticsProvider {
  return {
    id: 'age-pyramid',
    label: 'Age pyramid',
    gather(sim: SimBindings): ChartData | null {
      const records = sim.villagers() as unknown as VillagerRecord[];
      const pyramid = genealogyAnalysis.agePyramid(records);
      if (pyramid.length === 0) return null;
      return {
        kind: 'bar',
        bars: pyramid.map((b) => ({ label: b.age, value: b.count })),
        value: pyramid.reduce((s, b) => s + b.count, 0),
        subtitle: 'living villagers',
      };
    },
  };
}

/** Food stock trend over completed years, plus current stock. */
function foodStockProvider(): StatisticsProvider {
  return {
    id: 'food-stock',
    label: 'Food stock',
    gather(sim: SimBindings): ChartData | null {
      const records = sim.yearlyRecords();
      if (records.length === 0) return null;
      const last = records[records.length - 1];
      return {
        kind: 'line',
        points: records.map((r) => ({ x: `Y${r.year}`, y: r.food })),
        value: Math.round(last.food),
        subtitle: `current: ${Math.round(sim.getState().food)}`,
      };
    },
  };
}

/**
 * Human-readable label for each DeathCause, used by the deaths-by-cause chart.
 *  The keyed object is also the canonical list of causes to render.
 */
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

/** Deaths this year by cause — one bar per DeathCause. */
function deathsByCauseProvider(): StatisticsProvider {
  return {
    id: 'deaths-by-cause',
    label: 'Deaths by cause',
    gather(sim: SimBindings): ChartData | null {
      const causes = sim.getDeathsByCause();
      const allCauses = Object.keys(DEATH_CAUSE_LABELS) as DeathCause[];
      const total = allCauses.reduce((sum, c) => sum + causes[c], 0);
      if (total === 0 && recordsEmpty(sim)) return null;
      return {
        kind: 'bar',
        bars: allCauses.map((c) => ({
          label: DEATH_CAUSE_LABELS[c],
          value: causes[c],
        })),
        value: total,
        subtitle: 'this year',
      };
    },
  };
}

/** Current temperature from the climate snapshot. */
function temperatureProvider(): StatisticsProvider {
  return {
    id: 'temperature',
    label: 'Temperature',
    gather(sim: SimBindings): ChartData | null {
      const snap = sim.climateSnapshot();
      return {
        kind: 'stat',
        value: `${snap.temperature.toFixed(1)} \u00B0C`,
        subtitle: `season ${snap.season}, day ${snap.dayOfYear}`,
      };
    },
  };
}

/** Animal populations and fish stock from the ecology state. */
function ecologyProvider(): StatisticsProvider {
  return {
    id: 'ecology',
    label: 'Ecology',
    gather(sim: SimBindings): ChartData | null {
      const eco = sim.ecologyState();
      const bars = SPECIES.map((label, i) => ({
        label,
        value: eco.animalPop[i] ?? 0,
      }));
      const fish = eco.fishStock.length
        ? eco.fishStock.reduce((s, v) => s + v, 0) / eco.fishStock.length
        : 0;
      return {
        kind: 'bar',
        bars,
        value: Math.round(fish * 100),
        subtitle: `avg fish stock ${(fish * 100).toFixed(0)}%`,
      };
    },
  };
}

function recordsEmpty(sim: SimBindings): boolean {
  try {
    return sim.yearlyRecords().length === 0;
  } catch {
    return true;
  }
}

statisticsRegistry.registerProvider(populationProvider());
statisticsRegistry.registerProvider(agePyramidProvider());
statisticsRegistry.registerProvider(foodStockProvider());
statisticsRegistry.registerProvider(deathsByCauseProvider());
statisticsRegistry.registerProvider(temperatureProvider());
statisticsRegistry.registerProvider(ecologyProvider());
// ---------------------------------------------------------------------------
// Chart rendering
// ---------------------------------------------------------------------------

function renderStatChart(p: StatisticsPayload): string {
  return `
    <div class="observer-chart-stat">
      <div class="observer-chart-stat-value">${escapeHtml(String(p.value ?? ''))}</div>
      <div class="observer-chart-stat-label">${escapeHtml(p.label)}</div>
      ${p.subtitle ? `<div class="observer-chart-stat-sub">${escapeHtml(p.subtitle)}</div>` : ''}
    </div>
  `.trim();
}

function renderBarChart(p: StatisticsPayload): string {
  const bars = p.bars ?? [];
  const max = Math.max(1, ...bars.map((b) => b.value));
  const html = bars
    .map(
      (b) => `
      <div class="observer-chart-bar">
        <div class="observer-chart-bar-label">${escapeHtml(b.label)}</div>
        <div class="observer-chart-bar-track">
          <div class="observer-chart-bar-fill" style="width: ${Math.round((b.value / max) * 100)}%"></div>
        </div>
        <div class="observer-chart-bar-value">${b.value}</div>
      </div>
    `,
    )
    .join('');
  return `<div class="observer-chart-bars">${html}</div>`;
}

function renderLineChart(p: StatisticsPayload): string {
  const points = p.points ?? [];
  if (points.length === 0) return '<div class="observer-chart-line">no data</div>';
  const ys = points.map((pt) => pt.y);
  const max = Math.max(1, ...ys);
  const min = Math.min(0, ...ys);
  const range = max - min || 1;
  const html = points
    .map(
      (pt) => `
      <div class="observer-chart-line-point" style="bottom: ${Math.round(
        ((pt.y - min) / range) * 100,
      )}%;">
        <span class="observer-chart-line-value">${pt.y}</span>
      </div>
    `,
    )
    .join('');
  const labels = points.map((pt) => `<span>${escapeHtml(String(pt.x))}</span>`).join('');
  return `
    <div class="observer-chart-line">
      <div class="observer-chart-line-plot">${html}</div>
      <div class="observer-chart-line-axis">${labels}</div>
    </div>
  `.trim();
}

function renderChart(p: StatisticsPayload): string {
  switch (p.kind) {
    case 'stat':
      return renderStatChart(p);
    case 'bar':
      return renderBarChart(p);
    case 'line':
      return renderLineChart(p);
    default:
      return `<div class="observer-chart">unknown chart kind</div>`;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Render the complete statistics panel HTML for the given sim bindings. */
export function renderStatisticsShell(sim: SimBindings): string {
  const charts = gatherAll(sim);
  const panels = charts
    .map(
      (p) => `
    <div class="observer-chart-panel" id="observer-chart-${escapeHtml(p.id)}">
      <h3 class="observer-chart-title">${escapeHtml(p.label)}</h3>
      ${renderChart(p)}
      ${p.subtitle ? `<div class="observer-chart-sub">${escapeHtml(p.subtitle)}</div>` : ''}
    </div>
  `,
    )
    .join('');
  return `
    <div class="observer-panel observer-statistics" aria-label="Statistics">
      <h2>Statistics</h2>
      <div class="observer-charts">${panels || '<div class="observer-no-data">no data available yet</div>'}</div>
    </div>
  `.trim();
}

/** Renders the statistics panel into the 'statistics' region and refreshes it
 *  every render tick so the charts reflect live sim data. */
class StatisticsSystem implements ObserverSystem {
  readonly name = 'statistics';

  onMount(ctx: ObserverContext): void {
    ctx.renderRegion('statistics', renderStatisticsShell(ctx.sim));
  }

  render(ctx: ObserverContext): void {
    ctx.renderRegion('statistics', renderStatisticsShell(ctx.sim));
  }
}

registry.registerSystem(new StatisticsSystem());

export { StatisticsSystem };
