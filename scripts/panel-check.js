/**
 * panel-check.js: the verdict of `npm run check-panels` over one live session
 * (scripts/check-panels.mjs gathers the snapshot from the page). Pure.
 *
 * A session passes when the console is clean, the canvas shows the world,
 * every panel opened by its key is unfolded, every debug overlay has a button
 * and tinted visible tiles, the chronicle lists entries and a click on one
 * marks its subject on the canvas, every BRIEF chart draws data, and no two
 * of the HUD and panels cover each other.
 */

/** Below this share of non-background canvas pixels the world is not drawn. */
export const MIN_CANVAS_SHARE = 0.1;

/** The panels the check opens by key (O, C, S) and the inspector. */
export const OPENED_PANELS = ['overlays', 'chronicle', 'statistics', 'inspector'];

/** Console message types that are not problems: plain output. */
const QUIET_TYPES = new Set(['log', 'debug', 'info', 'endGroup', 'trace', 'dir', 'table', 'clear']);
/** Software GL's note when the harness reads canvas pixels back for its own
 *  checks and screenshots: caused by the check, not the app. */
const READBACK_STALL = /GL Driver Message \(OpenGL, Performance, [^)]*\): GPU stall due to ReadPixels/;

/** Whether a console message (Playwright type and text) fails the session:
 *  errors, warnings and grouped warnings (PixiJS deprecations), except the
 *  harness's own readback stalls. */
export function isConsoleProblem(type, text) {
  if (QUIET_TYPES.has(type)) return false;
  return !READBACK_STALL.test(text);
}

/** @type {import('./panel-check.d.ts').panelCheckProblems} */
export function panelCheckProblems(snap, { overlayIds, briefCharts }) {
  const at = (msg) => `${snap.label}: ${msg}`;
  const out = [];
  for (const e of snap.consoleErrors) out.push(at(`console error: ${e}`));
  if (!(snap.canvasShare >= MIN_CANVAS_SHARE)) {
    out.push(at(`canvas is blank: ${(snap.canvasShare * 100).toFixed(1)}% drawn (need ${MIN_CANVAS_SHARE * 100}%)`));
  }
  for (const id of OPENED_PANELS) {
    if (snap.folded[id] !== false) out.push(at(`${id} panel is still folded after its key press`));
  }
  for (const id of overlayIds) {
    if (!snap.overlayButtons.includes(id)) out.push(at(`overlays panel has no ${id} button`));
    const tiles = snap.overlaysDrawn[id];
    if (tiles === undefined) out.push(at(`overlay ${id} never drew`));
    else if (!(tiles > 0)) out.push(at(`overlay ${id} drew on 0 tiles`));
  }
  const { entries, jump } = snap.chronicle;
  if (entries === 0) out.push(at('chronicle lists no entries'));
  else if (!jump) out.push(at('chronicle has no entry with a subject to jump to'));
  else if (jump.marker !== jump.expected) {
    out.push(
      at(
        `chronicle click on "${jump.entry}" should mark ${jump.expected} on the canvas, marked ${jump.marker ?? 'none'}`,
      ),
    );
  }
  for (const id of briefCharts) {
    const chart = snap.charts.find((c) => c.id === id);
    if (!chart) out.push(at(`statistics chart ${id} is missing`));
    // A headline of 0 with nothing drawn is a real reading (no deaths yet).
    else if (chart.noData || (chart.marks === 0 && chart.value !== '0'))
      out.push(at(`statistics chart ${id} draws no data`));
  }
  for (const o of snap.overlaps) {
    const r = o.rect;
    out.push(at(`#${o.a} overlaps #${o.b} over ${Math.round(r.right - r.left)}x${Math.round(r.bottom - r.top)} px`));
  }
  return out;
}

/** @type {import('./panel-check.d.ts').debugMenuProblems} */
export function debugMenuProblems(snap, { disasters }) {
  const out = [];
  if (snap.normalModeMenu) out.push('debug menu: shown in normal mode, without ?debug=1');
  for (const type of disasters) {
    if (!snap.buttons.includes(type)) out.push(`debug menu: no ${type} button`);
  }
  for (const s of snap.spawns) {
    if (!/spawned/i.test(s.status)) out.push(`debug menu: clicking ${s.type} did not report a spawn`);
    if (!s.chronicled) out.push(`debug menu: spawned ${s.type}, but the chronicle disasters filter does not list it`);
  }
  return out;
}
