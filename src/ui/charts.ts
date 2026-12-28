/**
 * Chart drawing for the statistics panel: small, dependency-free SVG charts
 * built as strings (the observer panels render HTML). Pure functions, so they
 * run in Node under vitest and in the browser alike.
 *
 *   lineChart     one or more series over time, with axes and a legend
 *   barChart      horizontal bars, one per label (optionally coloured)
 *   pyramidChart  age pyramid: male bars left, female bars right
 *   stackedChart  stacked columns (e.g. deaths by cause per year)
 */
import { escapeHtml } from './html.js';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Series {
  readonly name: string;
  readonly points: ReadonlyArray<Point>;
  /** CSS colour; defaults to the palette by series index. */
  readonly colour?: string;
}

export interface Bar {
  readonly label: string;
  readonly value: number;
  readonly colour?: string;
  /** Optional second marker drawn as a tick on the bar (e.g. a forecast). */
  readonly marker?: number;
}

export interface PyramidRow {
  readonly label: string;
  readonly left: number;
  readonly right: number;
}

export interface Stack {
  readonly label: string;
  readonly segments: ReadonlyArray<{ readonly name: string; readonly value: number }>;
}

/** One resource: its count now and its history. */
export interface ResourceRow {
  readonly id: string;
  readonly label: string;
  readonly unit: string;
  readonly count: number;
  readonly points: ReadonlyArray<Point>;
}

/** Distinct, readable on the dark panel background. */
export const PALETTE: readonly string[] = [
  '#e8b04a',
  '#6fc06a',
  '#5aa0e0',
  '#e0606a',
  '#b48ae0',
  '#4ac0b8',
  '#e0884a',
  '#c0c060',
  '#8090a0',
  '#e070b0',
  '#70d0e0',
  '#a0a0ff',
  '#d0a080',
  '#60a060',
  '#ff9090',
  '#b0b0b0',
];

const W = 300;
const H = 120;
const PAD = { left: 34, right: 6, top: 6, bottom: 18 };
const AXIS = '#77705a';
const TEXT = '#cfc6a8';

export function colourAt(i: number): string {
  return PALETTE[i % PALETTE.length];
}

/** Compact number label: 1234 -> 1.2k, 0.5 -> 0.5. */
export function shortNumber(v: number): string {
  const a = Math.abs(v);
  if (a >= 10_000) return `${(v / 1000).toFixed(0)}k`;
  if (a >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (a >= 10 || Number.isInteger(v)) return v.toFixed(0);
  return v.toFixed(1);
}

function svg(body: string, height = H): string {
  return `<svg class="observer-chart-svg" viewBox="0 0 ${W} ${height}" width="100%" role="img" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}

function text(x: number, y: number, s: string, anchor: 'start' | 'middle' | 'end' = 'start'): string {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" fill="${TEXT}" font-size="8" text-anchor="${anchor}">${escapeHtml(s)}</text>`;
}

function legend(names: ReadonlyArray<{ name: string; colour: string }>): string {
  if (names.length < 2) return '';
  const items = names
    .map((n) => `<span class="observer-chart-key"><i style="background:${n.colour}"></i>${escapeHtml(n.name)}</span>`)
    .join('');
  return `<div class="observer-chart-legend">${items}</div>`;
}

/** Line chart of `series` over a shared x axis. `xLabel` formats axis ticks. */
export function lineChart(
  series: ReadonlyArray<Series>,
  opts: {
    readonly xLabel?: (x: number) => string;
    readonly yFormat?: (y: number) => string;
    readonly zeroBased?: boolean;
  } = {},
): string {
  const all = series.flatMap((s) => s.points);
  if (all.length === 0) return '<div class="observer-no-data">no data yet</div>';
  const yFmt = opts.yFormat ?? shortNumber;
  const xFmt = opts.xLabel ?? ((x: number) => shortNumber(x));
  let xMin = Math.min(...all.map((p) => p.x));
  let xMax = Math.max(...all.map((p) => p.x));
  let yMin = Math.min(...all.map((p) => p.y));
  let yMax = Math.max(...all.map((p) => p.y));
  if (opts.zeroBased !== false) yMin = Math.min(0, yMin);
  // A single x is padded either side to draw; the axis still names the data.
  const single = xMax === xMin;
  const xData = xMin;
  if (single) ((xMin -= 1), (xMax += 1));
  if (yMax === yMin) yMax = yMin + 1;
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const sx = (x: number): number => PAD.left + ((x - xMin) / (xMax - xMin)) * pw;
  const sy = (y: number): number => PAD.top + ph - ((y - yMin) / (yMax - yMin)) * ph;
  const parts: string[] = [];
  // Gridlines and y labels at min, middle, max.
  for (const y of [yMin, (yMin + yMax) / 2, yMax]) {
    parts.push(
      `<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${sy(y).toFixed(1)}" y2="${sy(y).toFixed(1)}" stroke="${AXIS}" stroke-width="0.5" stroke-dasharray="2 2"/>`,
    );
    parts.push(text(PAD.left - 3, sy(y) + 3, yFmt(y), 'end'));
  }
  if (single) {
    parts.push(text(sx(xData), H - 5, xFmt(xData), 'middle'));
  } else {
    parts.push(text(PAD.left, H - 5, xFmt(xMin), 'start'));
    parts.push(text(W - PAD.right, H - 5, xFmt(xMax), 'end'));
  }
  const keys: Array<{ name: string; colour: string }> = [];
  series.forEach((s, i) => {
    const colour = s.colour ?? colourAt(i);
    keys.push({ name: s.name, colour });
    if (s.points.length === 0) return;
    const d = s.points.map((p, k) => `${k === 0 ? 'M' : 'L'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join('');
    parts.push(
      `<path d="${d}" fill="none" stroke="${colour}" stroke-width="1.5" data-series="${escapeHtml(s.name)}"/>`,
    );
    const last = s.points[s.points.length - 1];
    parts.push(`<circle cx="${sx(last.x).toFixed(1)}" cy="${sy(last.y).toFixed(1)}" r="2" fill="${colour}"/>`);
  });
  return svg(parts.join('')) + legend(keys);
}

/** Horizontal bar chart. Bars with a `marker` get a tick at that value. */
export function barChart(bars: ReadonlyArray<Bar>, opts: { readonly format?: (v: number) => string } = {}): string {
  if (bars.length === 0) return '<div class="observer-no-data">no data yet</div>';
  const fmt = opts.format ?? shortNumber;
  const rowH = 11;
  const height = bars.length * rowH + 4;
  const labelW = 70;
  const valueW = 34;
  const values = bars.flatMap((b) => [b.value, b.marker ?? 0]);
  const max = Math.max(1e-9, ...values.map(Math.abs));
  const hasNegative = values.some((v) => v < 0);
  const zero = labelW + (hasNegative ? (W - labelW - valueW) / 2 : 0);
  const span = W - labelW - valueW - (hasNegative ? (W - labelW - valueW) / 2 : 0);
  const sx = (v: number): number => zero + (v / max) * span;
  const parts = bars.map((b, i) => {
    const y = 2 + i * rowH;
    const x0 = Math.min(zero, sx(b.value));
    const w = Math.abs(sx(b.value) - zero);
    const colour = b.colour ?? colourAt(i);
    const marker =
      b.marker === undefined
        ? ''
        : `<line x1="${sx(b.marker).toFixed(1)}" x2="${sx(b.marker).toFixed(1)}" y1="${y - 1}" y2="${y + rowH - 2}" stroke="#ffffff" stroke-width="1.5"/>`;
    return (
      text(labelW - 3, y + 8, b.label, 'end') +
      `<rect x="${x0.toFixed(1)}" y="${y}" width="${Math.max(w, 0.5).toFixed(1)}" height="${rowH - 3}" fill="${colour}" data-value="${b.value}"/>` +
      marker +
      text(W - 2, y + 8, fmt(b.value), 'end')
    );
  });
  return svg(parts.join(''), height);
}

const SPARK_W = 100;
const SPARK_H = 16;

/** A bare line from 0 to the series' own peak, over the x range given. */
function sparkline(points: ReadonlyArray<Point>, xMin: number, xMax: number): string {
  const peak = Math.max(0, ...points.map((p) => p.y));
  const sx = (x: number): string => (xMax > xMin ? ((x - xMin) / (xMax - xMin)) * SPARK_W : 0).toFixed(1);
  const sy = (y: number): string => (SPARK_H - 1 - (peak > 0 ? y / peak : 0) * (SPARK_H - 2)).toFixed(1);
  const d = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${sx(p.x)},${sy(p.y)}`).join('');
  // One moment has no line of its own: draw it level across.
  const level = xMax > xMin ? '' : `L${SPARK_W},${sy(points[points.length - 1].y)}`;
  return `<svg viewBox="0 0 ${SPARK_W} ${SPARK_H}" preserveAspectRatio="none" role="img" xmlns="http://www.w3.org/2000/svg"><title>peak ${shortNumber(peak)}</title><path d="${d}${level}" fill="none" stroke="${PALETTE[0]}" stroke-width="1.5" vector-effect="non-scaling-stroke"/></svg>`;
}

/** One row per resource: its name, its history as a line, its count now. The
 *  lines share one time axis; each has its own scale. */
export function resourceTable(rows: ReadonlyArray<ResourceRow>): string {
  const xs = rows.flatMap((r) => r.points.map((p) => p.x));
  if (xs.length === 0) return '<div class="observer-no-data">no data yet</div>';
  const xMin = Math.min(...xs);
  const xMax = Math.max(...xs);
  const cells = rows.map((r) => {
    const count = `${shortNumber(r.count)}${r.unit ? ` ${r.unit}` : ''}`;
    return `<div class="observer-resource" data-resource="${escapeHtml(r.id)}"><span>${escapeHtml(r.label)}</span>${sparkline(r.points, xMin, xMax)}<b>${escapeHtml(count)}</b></div>`;
  });
  return `<div class="observer-resources">${cells.join('')}</div>`;
}

/** Age pyramid: one row per age band (youngest at the bottom), `left` bars
 *  grow left from the centre and `right` bars grow right. */
export function pyramidChart(
  rows: ReadonlyArray<PyramidRow>,
  names: readonly [string, string] = ['male', 'female'],
): string {
  if (rows.length === 0) return '<div class="observer-no-data">no data yet</div>';
  const rowH = 10;
  const height = rows.length * rowH + 14;
  const mid = W / 2;
  const half = W / 2 - 34;
  const max = Math.max(1, ...rows.flatMap((r) => [r.left, r.right]));
  const colours = ['#5aa0e0', '#e0788a'];
  const parts = [...rows].reverse().map((r, i) => {
    const y = 2 + i * rowH;
    const lw = (r.left / max) * half;
    const rw = (r.right / max) * half;
    return (
      `<rect x="${(mid - 14 - lw).toFixed(1)}" y="${y}" width="${lw.toFixed(1)}" height="${rowH - 2}" fill="${colours[0]}"/>` +
      `<rect x="${(mid + 14).toFixed(1)}" y="${y}" width="${rw.toFixed(1)}" height="${rowH - 2}" fill="${colours[1]}"/>` +
      text(mid, y + 7, r.label, 'middle') +
      (r.left ? text(mid - 16 - lw, y + 7, String(r.left), 'end') : '') +
      (r.right ? text(mid + 16 + rw, y + 7, String(r.right), 'start') : '')
    );
  });
  parts.push(text(4, height - 3, names[0]), text(W - 4, height - 3, names[1], 'end'));
  return (
    svg(parts.join(''), height) +
    legend([
      { name: names[0], colour: colours[0] },
      { name: names[1], colour: colours[1] },
    ])
  );
}

/** Stacked columns, one per stack, segments coloured by name (stable across
 *  stacks). Only segment names with a non-zero value anywhere get a colour. */
export function stackedChart(stacks: ReadonlyArray<Stack>): string {
  if (stacks.length === 0) return '<div class="observer-no-data">no data yet</div>';
  const names = [...new Set(stacks.flatMap((s) => s.segments.filter((g) => g.value > 0).map((g) => g.name)))];
  const colourOf = new Map(names.map((n, i) => [n, colourAt(i)]));
  const totals = stacks.map((s) => s.segments.reduce((a, g) => a + g.value, 0));
  const max = Math.max(1, ...totals);
  const pw = W - PAD.left - PAD.right;
  const ph = H - PAD.top - PAD.bottom;
  const colW = Math.min(28, pw / stacks.length);
  const parts: string[] = [];
  for (const y of [0, max / 2, max]) {
    const py = PAD.top + ph - (y / max) * ph;
    parts.push(
      `<line x1="${PAD.left}" x2="${W - PAD.right}" y1="${py.toFixed(1)}" y2="${py.toFixed(1)}" stroke="${AXIS}" stroke-width="0.5" stroke-dasharray="2 2"/>`,
    );
    parts.push(text(PAD.left - 3, py + 3, shortNumber(y), 'end'));
  }
  stacks.forEach((s, i) => {
    const x = PAD.left + i * (pw / stacks.length) + (pw / stacks.length - colW) / 2;
    let top = PAD.top + ph;
    for (const g of s.segments) {
      if (g.value <= 0) continue;
      const h = (g.value / max) * ph;
      top -= h;
      parts.push(
        `<rect x="${x.toFixed(1)}" y="${top.toFixed(1)}" width="${(colW - 2).toFixed(1)}" height="${h.toFixed(1)}" fill="${colourOf.get(g.name)}" data-segment="${escapeHtml(g.name)}"><title>${escapeHtml(`${s.label} ${g.name}: ${g.value}`)}</title></rect>`,
      );
    }
    parts.push(text(x + colW / 2 - 1, H - 5, s.label, 'middle'));
  });
  return svg(parts.join('')) + legend(names.map((n) => ({ name: n, colour: colourOf.get(n)! })));
}
