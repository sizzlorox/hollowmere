#!/usr/bin/env node
/**
 * building-manifest.js: writes a building art fragment (assets/manifest.d/*.json)
 * from its spec, so no one hand-types 9 entries per building.
 *
 *   node scripts/building-manifest.js <spec.json> [--check]
 *
 * A spec (e.g. assets/buildings/buildings-a.spec.json) lists what PixelLab
 * made: each building's active object (create_object_pro_flash), its
 * create_object_state states, and one shared stake site per footprint size.
 * Every PNG is PixelLab's download, saved unchanged. This turns them into the
 * keys src/renderer/game-id.ts asks for, building/<id>/<stage>/<season>:
 *
 *   planned, cleared             -> the stake site for the footprint size
 *   materials                    -> the under-construction (scaffold) state
 *   under-construction, damaged, ruin, active/Winter, active/Autumn -> its own state
 *   abandoned                    -> the damaged state
 *   damaged/Winter (optional)    -> damaged and abandoned in winter
 *   active/Summer                -> the active object (skipped when `external`:
 *                                   another fragment already registers it)
 *
 * The anchor is the footprint's front corner: the centre of the drawing's
 * opaque width, on its lowest opaque row (the world-slice convention).
 * `chimney` (houses; hearth smoke, src/renderer/systems/effects.ts) is given
 * per file in the spec, as is `paintedSmokeRows` (top rows that hold only smoke
 * painted into the picture; not drawn, src/renderer/art.ts). An active with `plot: true` (the field marker) is a
 * flat plot something lies inside: its entry gets `groundCentre`, the centre
 * of its ground diamond measured from its pixels (src/renderer/frame-entities.ts
 * lifts the crop there). An active or state with `tool: "pixelart_workbench"`
 * was drawn or edited with PixelLab's free pixel tools: its `edit` says what
 * was done and a state's `source` defaults to its active picture. An image's charge sits on its first key (0 on reuses);
 * the ledger is docs/devlog/art-budget.md.
 * --check exits 1 when the fragment on disk differs from what would be written.
 */
import fs from 'node:fs';
import path from 'node:path';
import { decodePng } from './png-pixels.js';

const ROOT = process.cwd();
const args = process.argv.slice(2);
const check = args.includes('--check');
const specPath = args.find((a) => !a.startsWith('--'));
if (!specPath) {
  console.error('usage: node scripts/building-manifest.js <spec.json> [--check]');
  process.exit(2);
}
const spec = JSON.parse(fs.readFileSync(path.resolve(ROOT, specPath), 'utf8'));
const STYLE_IMAGE = 'assets/style/reference.png';
const PALETTE = 'assets/style/palette.json';

/** Foot anchor of a PNG: centre of the opaque width, lowest opaque row. */
function footAnchor(file) {
  const img = decodePng(fs.readFileSync(path.join(ROOT, file)));
  let minX = Infinity,
    maxX = -1,
    maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.rgba[(y * img.width + x) * 4 + 3] === 0) continue;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  if (maxX < 0) throw new Error(`${file} is fully transparent`);
  return { anchor: [Math.round((minX + maxX) / 2), maxY], width: img.width, height: img.height };
}

/** Ground-diamond centre of a flat plot drawing: x midway between its
 *  leftmost and rightmost opaque columns, y the lowest row reaching both
 *  (its side corners). */
function groundCentre(file) {
  const img = decodePng(fs.readFileSync(path.join(ROOT, file)));
  const spans = [];
  let minX = Infinity,
    maxX = -1;
  for (let y = 0; y < img.height; y++) {
    let lo = -1,
      hi = -1;
    for (let x = 0; x < img.width; x++) {
      if (img.rgba[(y * img.width + x) * 4 + 3] === 0) continue;
      if (lo < 0) lo = x;
      hi = x;
    }
    spans.push([lo, hi]);
    if (lo >= 0) {
      minX = Math.min(minX, lo);
      maxX = Math.max(maxX, hi);
    }
  }
  let sideY = -1;
  spans.forEach(([lo, hi], y) => {
    if (lo === minX && hi === maxX) sideY = y;
  });
  if (sideY < 0) throw new Error(`${file} is fully transparent`);
  return [(minX + maxX) / 2, sideY];
}

/** Pro Flash object params, with the shared style lock filled in. */
function objectParams(p) {
  return {
    ...p,
    n_directions: 1,
    view: 'high top-down',
    palette_name: 'Hollowmere Frontier',
    palette: PALETTE,
    style_image: STYLE_IMAGE,
    style_image_note: spec.styleImageNote,
  };
}

const charged = new Set();
/** `sameAnchorAs`: a state stands on its active object's anchor. A state is an
 *  edit of the same canvas, so the building keeps its pixels; snow drifts,
 *  rubble and material piles reach lower and would lift it off its tile. */
function makeEntry({ file, stage, season, footprint, pixellab, chimney, paintedSmokeRows, note, sameAnchorAs }) {
  const own = footAnchor(file);
  const { width, height } = own;
  const anchor = sameAnchorAs ?? own.anchor;
  const first = !charged.has(file);
  charged.add(file);
  return {
    file,
    category: 'building',
    stage,
    season,
    anchor,
    anchorNote: sameAnchorAs
      ? `the active object's anchor (front corner of the ${footprint}x${footprint} footprint): a state is an edit of the same canvas, so the building stands on the same pixels`
      : `front corner of the ${footprint}x${footprint} footprint: centre of the drawing's opaque width, on its lowest opaque row`,
    ...(chimney ? { chimney } : {}),
    ...(paintedSmokeRows ? { paintedSmokeRows } : {}),
    ...(note ? { note } : {}),
    ...standInFields(pixellab),
    frameData: { frameWidth: width, frameHeight: height, frameCount: 1, directions: 1, seasons: 1 },
    pixellab: { ...pixellab, chargedGenerations: first ? pixellab.chargedGenerations : 0 },
  };
}

/** A picture from the free pixel tools is a stand-in (scripts/stand-ins.js):
 *  it stands where a paid generation belongs, until credits allow one. */
function standInFields(pixellab) {
  if (pixellab.tool !== WORKBENCH) return {};
  const from = pixellab.params.source ? `an edit of ${pixellab.params.source}` : 'from a blank canvas';
  const what = String(pixellab.params.edit ?? 'picture').split(':')[0];
  return {
    standIn: true,
    standInReason: `${what}: drawn with the free pixelart_workbench (${from}), not generated: waits for a paid PixelLab generation (credits ran out; docs/devlog/art-budget.md, Remaining art)`,
  };
}

/** A picture made or edited with PixelLab's free pixel tools
 *  (pixelart_workbench): `edit` says what was drawn, `source` what it edited. */
const WORKBENCH = 'pixelart_workbench';
function workbenchSource(o, source) {
  const { file, chimney, edit, tool, ...rest } = o; // eslint-disable-line no-unused-vars
  return {
    tool,
    ...rest,
    assembly: 'the PNG the pixel tools returned, saved unchanged',
    params: { ...(source ? { source } : {}), edit, palette_name: 'Hollowmere Frontier', palette: PALETTE },
  };
}

function objectSource(o) {
  if (o.tool === WORKBENCH) return workbenchSource(o, o.source);
  const { file, chimney, paintedSmokeRows, params, plot, ...rest } = o; // eslint-disable-line no-unused-vars
  return {
    tool: 'create_object_pro_flash',
    ...rest,
    assembly: 'the one-direction PNG saved unchanged',
    params: objectParams(params),
  };
}

function stateSource(s, activeId, activeTool) {
  if (s.tool === WORKBENCH) {
    const { source, ...rest } = s;
    return workbenchSource(rest, source ?? (activeTool === WORKBENCH ? activeId : `object:${activeId}:unknown`));
  }
  const { file, chimney, paintedSmokeRows, edit, seed, ...rest } = s; // eslint-disable-line no-unused-vars
  return {
    tool: 'create_object_state',
    ...rest,
    assembly: 'the one-direction PNG saved unchanged',
    params: {
      object_id: activeId,
      edit_description: edit,
      seed,
      palette_name: 'Hollowmere Frontier',
      palette: PALETTE,
    },
  };
}

/** The composed manifest's entry for a key registered by another fragment. */
function externalEntry(key) {
  for (const f of fs.readdirSync(path.join(ROOT, 'assets', 'manifest.d'))) {
    if (!f.endsWith('.json') || path.join('assets', 'manifest.d', f) === path.normalize(spec.fragment)) continue;
    const frag = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'manifest.d', f), 'utf8'));
    if (frag.assets?.[key]) return frag.assets[key];
  }
  throw new Error(`${key} is marked external but no other fragment registers it`);
}

const assets = {};
const put = (key, e) => {
  if (assets[key]) throw new Error(`${key} written twice`);
  assets[key] = e;
};

// States may sit under their building or in the flat top-level `states` list
// ({ building, state, ...fields }), in the order they were generated.
for (const { building, state, ...s } of spec.states ?? []) {
  const b = spec.buildings.find((x) => x.id === building);
  if (!b) throw new Error(`state ${state} names unknown building ${building}`);
  b.states ??= {};
  if (b.states[state]) throw new Error(`${building} ${state} listed twice`);
  b.states[state] = s;
}

for (const b of spec.buildings) {
  const key = (stage, season = 'Summer') => `building/${b.id}/${stage}/${season}`;
  const n = b.footprint;
  const chimneyOf = (o) => o.chimney ?? null;
  let activeId;
  let activeAnchor;
  if (b.active.external) {
    const ext = externalEntry(key('active'));
    activeId = ext.pixellab.id;
    activeAnchor = ext.anchor;
  } else {
    const e = makeEntry({
      file: b.active.file,
      stage: 'active',
      season: 'Summer',
      footprint: n,
      pixellab: objectSource(b.active),
      chimney: chimneyOf(b.active),
      paintedSmokeRows: b.active.paintedSmokeRows,
    });
    put(key('active'), b.active.plot ? { ...e, groundCentre: groundCentre(b.active.file) } : e);
    activeId = b.active.id;
    activeAnchor = e.anchor;
  }
  const stakes = spec.stakes[String(n)];
  for (const stage of ['planned', 'cleared']) {
    put(
      key(stage),
      makeEntry({
        file: stakes.file,
        stage,
        season: 'Summer',
        footprint: n,
        pixellab: objectSource(stakes),
        note: `the shared ${n}x${n} stake site (a pegged-out plot carries no building of its own yet)`,
      }),
    );
  }
  const states = b.states;
  const stateEntry = (name, stage, season, note) => {
    const s = states[name];
    if (!s) throw new Error(`${b.id} has no ${name} state`);
    return makeEntry({
      file: s.file,
      stage,
      season,
      footprint: n,
      pixellab: stateSource(s, activeId, b.active.tool),
      chimney: chimneyOf(s),
      paintedSmokeRows: s.paintedSmokeRows,
      note,
      sameAnchorAs: activeAnchor,
    });
  };
  put(key('under-construction'), stateEntry('under-construction', 'under-construction', 'Summer'));
  put(
    key('materials'),
    stateEntry('under-construction', 'materials', 'Summer', 'materials delivered: the scaffold state'),
  );
  put(key('damaged'), stateEntry('damaged', 'damaged', 'Summer'));
  put(key('abandoned'), stateEntry('damaged', 'abandoned', 'Summer', 'abandoned: the damaged state'));
  put(key('ruin'), stateEntry('ruin', 'ruin', 'Summer'));
  for (const season of ['Spring', 'Autumn', 'Winter']) {
    if (states[`active/${season}`]) put(key('active', season), stateEntry(`active/${season}`, 'active', season));
  }
  if (states['damaged/Winter']) {
    put(key('damaged', 'Winter'), stateEntry('damaged/Winter', 'damaged', 'Winter'));
    put(
      key('abandoned', 'Winter'),
      stateEntry('damaged/Winter', 'abandoned', 'Winter', 'abandoned: the damaged state'),
    );
  }
}

const out = JSON.stringify({ assets }, null, 2) + '\n';
const target = path.resolve(ROOT, spec.fragment);
if (check) {
  const onDisk = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
  if (onDisk !== out) {
    console.error(`${spec.fragment} is stale: run node scripts/building-manifest.js ${specPath}`);
    process.exit(1);
  }
  console.log(`${spec.fragment} up to date (${Object.keys(assets).length} entries)`);
} else {
  fs.writeFileSync(target, out);
  console.log(`wrote ${spec.fragment} (${Object.keys(assets).length} entries)`);
}
