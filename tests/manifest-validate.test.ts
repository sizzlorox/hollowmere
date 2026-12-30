/**
 * scripts/validate-manifest.js is the provenance gate for art: every manifest
 * entry must trace back to a real PixelLab job, point at a PNG that exists,
 * match its declared frame layout, and carry a foot anchor.
 *
 * Each test builds a fixture root (assets/manifest.json + PNGs) in a temp dir
 * and runs the real CLI against it with --root. A known-good fixture must
 * pass, so every failure case below fails for the reason it names, not
 * because the validator rejects everything.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  REPO,
  REAL_ID,
  baseManifest,
  cleanupFixtures,
  fixture,
  png,
  validate,
  type Json,
} from './art/manifest-fixture';
import { checkShots, shotSet, shotTable, spliceTable, type ShotResult } from '../scripts/season-shots-plan.js';
import { readManifest } from '../scripts/manifest-read.js';
import simData from '../data/tuning.js';

function tileEntry(): Json {
  return {
    pixellab: { tool: 'create_isometric_tile', id: REAL_ID, params: { description: 'grass', size: 64 } },
    file: 'assets/terrain/grass_Summer.png',
    anchor: [32, 32],
    frameData: { frameWidth: 64, frameHeight: 32, frameCount: 1, directions: 1, seasons: 1, animations: {} },
  };
}

/** 8 directions x 4 frames of 48x48: sheet is 4 columns by 8 rows. */
function walkEntry(): Json {
  return {
    pixellab: { tool: 'animate_character', id: REAL_ID, params: { action: 'walk' } },
    file: 'assets/animations/villager_walk.png',
    anchor: [24, 44],
    frameData: {
      frameWidth: 48,
      frameHeight: 48,
      frameCount: 32,
      directions: 8,
      seasons: 1,
      animations: { walk: { framesPerDirection: 4, fps: 8, directionRows: true } },
    },
  };
}

afterEach(cleanupFixtures);

const goodFiles = (): Record<string, Buffer> => ({
  'assets/terrain/grass_Summer.png': png(64, 32),
  'assets/animations/villager_walk.png': png(4 * 48, 8 * 48),
});

function withEntry(mutate: (e: Json) => void, key = 'terrain/grass/Summer'): string {
  const assets: Record<string, Json> = { 'terrain/grass/Summer': tileEntry(), 'animation/villager_walk': walkEntry() };
  mutate(assets[key]);
  return fixture(baseManifest(assets), goodFiles());
}

describe('validate-manifest', () => {
  it('passes the checked-in manifest (style lock, no assets yet)', () => {
    const r = validate(REPO);
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it('passes a well-formed manifest whose files match their frame data', () => {
    const r = validate(withEntry(() => {}));
    expect(r.out).toContain('manifest OK');
    expect(r.status).toBe(0);
  });

  it.each(['null', '[]', '42'])('reports a non-object manifest (%s) as invalid, not a crash', (text) => {
    const root = fixture(baseManifest({}), {});
    writeFileSync(join(root, 'assets', 'manifest.json'), text);
    const r = validate(root);
    expect(r.status).toBe(1);
    expect(r.out).toContain('manifest INVALID');
    expect(r.out).not.toContain('TypeError');
  });

  it.each(['tool', 'id', 'params'])('fails when pixellab.%s is missing', (field) => {
    const r = validate(withEntry((e) => delete (e.pixellab as Json)[field]));
    expect(r.status).toBe(1);
    expect(r.out).toContain(`pixellab.${field}`);
  });

  it('fails when the pixellab block is missing (legacy pixellabId only)', () => {
    const r = validate(
      withEntry((e) => {
        delete e.pixellab;
        e.pixellabId = 'pl_terrain_grass_Summer';
      }),
    );
    expect(r.status).toBe(1);
    expect(r.out).toContain('pixellab.tool');
  });

  it.each(['pl_terrain_grass_Summer', 'grass', ''])('fails on an invented pixellab.id %j', (id) => {
    const r = validate(withEntry((e) => ((e.pixellab as Json).id = id)));
    expect(r.status).toBe(1);
    expect(r.out).toContain('pixellab.id');
  });

  it('fails when params is not an object', () => {
    const r = validate(withEntry((e) => ((e.pixellab as Json).params = 'grass')));
    expect(r.status).toBe(1);
    expect(r.out).toContain('pixellab.params');
  });

  it('fails when the file does not exist', () => {
    const r = validate(withEntry((e) => (e.file = 'assets/terrain/nope.png')));
    expect(r.status).toBe(1);
    expect(r.out).toContain('assets/terrain/nope.png');
    expect(r.out).toMatch(/missing/i);
  });

  it('fails when a single-frame PNG size does not match frameWidth/frameHeight', () => {
    const assets = { 'terrain/grass/Summer': tileEntry() };
    const r = validate(fixture(baseManifest(assets), { 'assets/terrain/grass_Summer.png': png(64, 64) }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('64x64');
    expect(r.out).toContain('64x32');
  });

  it('fails when a sprite sheet size does not match frames x directions', () => {
    const assets = { 'animation/villager_walk': walkEntry() };
    // 8 columns x 4 rows: same pixel count, wrong layout.
    const r = validate(fixture(baseManifest(assets), { 'assets/animations/villager_walk.png': png(8 * 48, 4 * 48) }));
    expect(r.status).toBe(1);
    expect(r.out).toContain('384x192');
    expect(r.out).toContain('192x384');
  });

  it('fails when the file is not a PNG', () => {
    const assets = { 'terrain/grass/Summer': tileEntry() };
    const r = validate(fixture(baseManifest(assets), { 'assets/terrain/grass_Summer.png': Buffer.from('not a png') }));
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/not a valid PNG/);
  });

  it('fails when the foot anchor is missing', () => {
    const r = validate(withEntry((e) => delete e.anchor));
    expect(r.status).toBe(1);
    expect(r.out).toContain('anchor');
  });

  it('fails when the foot anchor lies outside the frame', () => {
    const r = validate(withEntry((e) => (e.anchor = [24, 60]), 'animation/villager_walk'));
    expect(r.status).toBe(1);
    expect(r.out).toContain('anchor');
  });

  it('reports a file that is a directory as invalid, not a crash', () => {
    const r = validate(withEntry((e) => (e.file = 'assets/terrain')));
    expect(r.status).toBe(1);
    expect(r.out).toContain('manifest INVALID');
    expect(r.out).toContain('not a valid PNG');
    expect(r.out).not.toContain('EISDIR');
  });

  it('fails when style.anchor is not the foot convention', () => {
    const m = baseManifest({});
    (m.style as Json).anchor = 'center';
    const r = validate(fixture(m, {}));
    expect(r.status).toBe(1);
    expect(r.out).toContain('style.anchor');
  });
});

/**
 * Stand-ins: art made without a paid PixelLab generation in place of one
 * (docs/devlog/art-budget.md, "Remaining art"). They carry `standIn: true` and
 * a `standInReason`; the validator prints how many there are and lists them.
 */
const STAND_IN_REASON = 'derived from the base villager walk; waits for a real generation';

/** Keys the validator lists under "stand-ins:" (lines "    <key>: <reason>"). */
function listedStandIns(out: string): Map<string, string> {
  const at = out.indexOf('\nstand-ins:');
  const listed = new Map<string, string>();
  if (at < 0) return listed;
  for (const line of out
    .slice(at + 1)
    .split('\n')
    .slice(1)) {
    const m = /^ {4}(\S+): (.+)$/.exec(line.trimEnd());
    if (m) listed.set(m[1], m[2]);
  }
  return listed;
}

describe('validate-manifest stand-ins', () => {
  it('reports zero stand-ins when no entry is one', () => {
    const r = validate(withEntry(() => {}));
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/^stand-ins: 0\b/m);
    expect(listedStandIns(r.out).size).toBe(0);
  });

  it('counts and lists a flagged stand-in with its reason', () => {
    const r = validate(
      withEntry((e) => {
        e.standIn = true;
        e.standInReason = STAND_IN_REASON;
        Object.assign(e.pixellab as Json, { id: '7c6256dc-e62d-4879-a109-a4b0794fc73c', chargedGenerations: 0 });
      }, 'animation/villager_walk'),
    );
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/^stand-ins: 1\b/m);
    expect([...listedStandIns(r.out)]).toEqual([['animation/villager_walk', STAND_IN_REASON]]);
  });

  it('fails when a stand-in gives no reason', () => {
    const r = validate(withEntry((e) => (e.standIn = true)));
    expect(r.status).toBe(1);
    expect(r.out).toContain('standInReason');
  });

  it('fails when a reason is given but standIn is not true', () => {
    const r = validate(withEntry((e) => (e.standInReason = STAND_IN_REASON)));
    expect(r.status).toBe(1);
    expect(r.out).toContain('standIn');
  });

  it.each([
    ['"yes"', 'yes'],
    ['1', 1],
    ['false', false],
  ])('fails when standIn is %s, not true', (_label, value) => {
    const r = validate(
      withEntry((e) => {
        e.standIn = value;
        e.standInReason = STAND_IN_REASON;
      }),
    );
    expect(r.status).toBe(1);
    expect(r.out).toContain('standIn');
  });

  it('fails when an entry made by a script (derivation) is not flagged', () => {
    const r = validate(
      withEntry(
        (e) => (e.derivation = { script: 'scripts/derive-villager-variant.js', from: 'animation/x' }),
        'animation/villager_walk',
      ),
    );
    expect(r.status).toBe(1);
    expect(r.out).toContain('assets["animation/villager_walk"]');
    expect(r.out).toContain('standIn');
  });

  it('fails when a building drawn with the free pixel tools is not flagged', () => {
    const assets: Record<string, Json> = { 'building/smithy/ruin/Summer': tileEntry() };
    (assets['building/smithy/ruin/Summer'].pixellab as Json).tool = 'pixelart_workbench';
    const r = validate(fixture(baseManifest(assets), goodFiles()));
    expect(r.status).toBe(1);
    expect(r.out).toContain('building/smithy/ruin/Summer');
    expect(r.out).toContain('standIn');
  });

  /**
   * A stand-in must not pass for a paid generation of its own: it states
   * chargedGenerations 0, a derived one borrows its source's id (the trace),
   * and no other stand-in carries a generated entry's id.
   */
  const OTHER_ID = '7c6256dc-e62d-4879-a109-a4b0794fc73c';
  const FRESH_ID = '11111111-2222-4333-8444-555555555555';
  function derivedStandIn(mutate: (walk: Json) => void = () => {}): string {
    return withEntry((e) => {
      e.standIn = true;
      e.standInReason = STAND_IN_REASON;
      e.derivation = { script: 'scripts/derive-villager-variant.js', from: 'terrain/grass/Summer' };
      (e.pixellab as Json).chargedGenerations = 0;
      mutate(e);
    }, 'animation/villager_walk');
  }

  it('passes a derived stand-in that borrows its source id and charged nothing', () => {
    const r = validate(derivedStandIn());
    expect(r.out).toMatch(/^stand-ins: 1\b/m);
    expect(r.status).toBe(0);
  });

  it.each([
    ['missing', undefined],
    ['1', 1],
    ['"0"', '0'],
  ])('fails when a stand-in states chargedGenerations %s, not 0', (_label, value) => {
    const r = validate(derivedStandIn((e) => ((e.pixellab as Json).chargedGenerations = value)));
    expect(r.status).toBe(1);
    expect(r.out).toContain('assets["animation/villager_walk"]');
    expect(r.out).toContain('chargedGenerations');
  });

  it('fails when a derived stand-in carries a fresh id, not its source id', () => {
    const r = validate(derivedStandIn((e) => ((e.pixellab as Json).id = FRESH_ID)));
    expect(r.status).toBe(1);
    expect(r.out).toContain(FRESH_ID);
    expect(r.out).toContain('terrain/grass/Summer');
  });

  it('fails when a derived stand-in names a source that is not in the manifest', () => {
    const r = validate(derivedStandIn((e) => ((e.derivation as Json).from = 'animation/nowhere')));
    expect(r.status).toBe(1);
    expect(r.out).toContain('animation/nowhere');
  });

  it("fails when a building stand-in drawn with the pixel tools carries a generated entry's id", () => {
    const assets: Record<string, Json> = {
      'terrain/grass/Summer': tileEntry(),
      'building/smithy/ruin/Summer': tileEntry(),
    };
    const ruin = assets['building/smithy/ruin/Summer'];
    Object.assign(ruin.pixellab as Json, { tool: 'pixelart_workbench', chargedGenerations: 0 });
    ruin.standIn = true;
    ruin.standInReason = 'the roof erased with the free pixel tools; waits for a real generation';
    const r = validate(fixture(baseManifest(assets), goodFiles()));
    expect(r.status).toBe(1);
    expect(r.out).toContain('building/smithy/ruin/Summer');
    expect(r.out).toContain('terrain/grass/Summer');
  });

  it('passes a pixel-tools building stand-in with its own id', () => {
    const assets: Record<string, Json> = {
      'terrain/grass/Summer': tileEntry(),
      'building/smithy/ruin/Summer': tileEntry(),
    };
    const ruin = assets['building/smithy/ruin/Summer'];
    Object.assign(ruin.pixellab as Json, { tool: 'pixelart_workbench', id: OTHER_ID, chargedGenerations: 0 });
    ruin.standIn = true;
    ruin.standInReason = 'the roof erased with the free pixel tools; waits for a real generation';
    const r = validate(fixture(baseManifest(assets), goodFiles()));
    expect(r.out).toMatch(/^stand-ins: 1\b/m);
    expect(r.status).toBe(0);
  });

  it('does not count a pixel-tools edit outside buildings as a building stand-in', () => {
    const r = validate(withEntry((e) => ((e.pixellab as Json).tool = 'pixelart_workbench')));
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/^stand-ins: 0\b/m);
  });
});

describe('validate-manifest stand-ins in the checked-in manifest', () => {
  type Entry = { derivation?: unknown; pixellab?: { tool?: string } };
  const fragmentsDir = join(REPO, 'assets', 'manifest.d');
  /** Stand-ins by the ledger's definition (art-budget.md, "Remaining art"), per fragment. */
  function ledgerDefinition(): Map<string, string> {
    const out = new Map<string, string>();
    for (const f of readdirSync(fragmentsDir).filter((n) => n.endsWith('.json'))) {
      const assets = JSON.parse(readFileSync(join(fragmentsDir, f), 'utf8')).assets as Record<string, Entry>;
      for (const [k, e] of Object.entries(assets)) {
        const made =
          e.derivation !== undefined || (k.startsWith('building/') && e.pixellab?.tool === 'pixelart_workbench');
        if (made) out.set(k, f);
      }
    }
    return out;
  }
  /** The "**total**" row of the ledger's Remaining art table. */
  function ledgerTotal(): number {
    const md = readFileSync(join(REPO, 'docs', 'devlog', 'art-budget.md'), 'utf8');
    const row = md.split('\n').find((l) => /^\| \*\*total\*\* \|/.test(l));
    expect(row, 'art-budget.md has a **total** row').toBeTruthy();
    return Number(row!.split('|')[3].replace(/\*/g, '').trim());
  }

  it('lists exactly the ledger stand-ins, each with a reason, and counts them', () => {
    const r = validate(REPO);
    expect(r.status).toBe(0);
    const listed = listedStandIns(r.out);
    const expected = ledgerDefinition();
    // None left: the worn earth edges were the last (devlog 58).
    expect(ledgerTotal()).toBe(0);
    expect(expected.size).toBe(0);
    expect([...listed.keys()].sort()).toEqual([...expected.keys()].sort());
    expect(r.out).toMatch(/^stand-ins: 0\b/m);
    for (const reason of listed.values()) expect(reason.length).toBeGreaterThan(20);
  });

  it('groups the list by fragment with per-fragment counts', () => {
    const r = validate(REPO);
    const counts: Record<string, number> = {};
    for (const f of ledgerDefinition().values()) counts[f] = (counts[f] ?? 0) + 1;
    for (const [f, n] of Object.entries(counts))
      expect(r.out).toMatch(new RegExp(`^ {2}${f.replace('.', '\\.')} \\(${n}\\)$`, 'm'));
  });
});

/**
 * --shots <file.json>: the four-season set's table (npm run season-shots
 * writes it beside docs/devlog/season-shots.md) checked against the manifest.
 * Fails on any unflagged placeholder (the coloured iso diamond) and on a key
 * drawn as a stand-in that the manifest does not flag; lists the flagged
 * stand-ins on screen.
 */
describe('validate-manifest --shots', () => {
  type Shot = Record<string, unknown>;
  const flagged = (): Record<string, Json> => {
    const walk = walkEntry();
    walk.standIn = true;
    walk.standInReason = STAND_IN_REASON;
    Object.assign(walk.pixellab as Json, { id: '7c6256dc-e62d-4879-a109-a4b0794fc73c', chargedGenerations: 0 });
    return { 'terrain/grass/Summer': tileEntry(), 'animation/villager_walk': walk };
  };
  const shot = (over: Shot = {}): Shot => ({
    name: 'season-spring',
    placeholderCount: 0,
    placeholderKeys: {},
    standInCount: 2,
    standInKeys: { 'animation/villager_walk': 2 },
    ...over,
  });
  function withShots(results: Shot[]): { root: string; shots: string } {
    const root = fixture(baseManifest(flagged()), goodFiles());
    const shots = join(root, 'shots.json');
    writeFileSync(shots, JSON.stringify({ set: 'seasons', results }));
    return { root, shots };
  }

  it('passes shots with zero placeholders and lists the flagged stand-ins on screen', () => {
    const { root, shots } = withShots([shot(), shot({ name: 'night' })]);
    const r = validate(root, ['--shots', shots]);
    expect(r.out).toContain('shots OK: 2 shots, 0 unflagged placeholders');
    expect(r.out).toMatch(/^stand-ins on screen: 1 key\(s\)$/m);
    expect(r.out).toMatch(/^ {2}animation\/villager_walk: 4 frames in season-spring, night$/m);
    expect(r.status).toBe(0);
  });

  it('fails on an unflagged placeholder, naming the shot and key', () => {
    const { root, shots } = withShots([
      shot({ placeholderCount: 1, placeholderKeys: { 'building/well/active/Summer': 1 } }),
    ]);
    const r = validate(root, ['--shots', shots]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('season-spring: 1 placeholders drawn (building/well/active/Summer x1)');
  });

  it('fails when a shot drew, as a stand-in, art the manifest does not flag', () => {
    const { root, shots } = withShots([shot({ standInCount: 1, standInKeys: { 'terrain/grass/Summer': 1 } })]);
    const r = validate(root, ['--shots', shots]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('season-spring: drew terrain/grass/Summer as a stand-in but the manifest does not flag it');
  });

  it('fails when the shots file is missing or has no results', () => {
    const root = fixture(baseManifest(flagged()), goodFiles());
    expect(validate(root, ['--shots', join(root, 'nope.json')]).out).toContain('nope.json');
    expect(validate(root, ['--shots', join(root, 'nope.json')]).status).toBe(1);
    const empty = join(root, 'empty.json');
    writeFileSync(empty, JSON.stringify({ set: 'seasons', results: [] }));
    const r = validate(root, ['--shots', empty]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('no shot results');
  });

  it('fails when --shots has no file', () => {
    const r = validate(fixture(baseManifest(flagged()), goodFiles()), ['--shots']);
    expect(r.status).toBe(1);
    expect(r.out).toContain('--shots needs');
  });
});

/**
 * The committed four-season table: every shot reported, zero unflagged
 * placeholders against the checked-in manifest, and the markdown is exactly
 * what shotTable makes of the committed results (not hand-edited).
 */
describe('docs/devlog/season-shots: the committed four-season table', () => {
  const base = join(REPO, 'docs', 'devlog', 'season-shots');

  it('checks clean against the manifest: 0 unflagged placeholders in every season shot', () => {
    const r = validate(REPO, ['--shots', `${base}.json`]);
    expect(r.out).toContain('0 unflagged placeholders');
    expect(r.status).toBe(0);
  });

  it('reports which stand-ins are on screen, each one flagged in the manifest', () => {
    const r = validate(REPO, ['--shots', `${base}.json`]);
    const head = /^stand-ins on screen: (\d+) key\(s\)$/m.exec(r.out);
    expect(head, 'the --shots report has a "stand-ins on screen" line').toBeTruthy();
    const keys = [...r.out.matchAll(/^ {2}(\S+): \d+ frames in .+$/gm)].map((m) => m[1]);
    expect(keys.length).toBe(Number(head![1]));
    // Task 50 (2026-12-21) replaced every stand-in with real art, so the committed set draws none.
    expect(keys.length).toBe(0);
    const { results } = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as { results: ShotResult[] };
    for (const s of results) expect(s.standInCount, s.name).toBe(0);
    const { manifest } = readManifest(REPO) as { manifest: { assets: Record<string, { standIn?: unknown }> } };
    for (const k of keys) expect(manifest.assets[k]?.standIn, k).toBe(true);
  });

  it('covers every shot of the seasons set, and the .md table is shotTable of the .json', () => {
    const { results, set } = JSON.parse(readFileSync(`${base}.json`, 'utf8')) as { set: string; results: ShotResult[] };
    expect(set).toBe('seasons');
    expect(results.map((r) => r.name)).toEqual(shotSet('seasons', simData.calendar).shots.map((s) => s.name));
    const { manifest } = readManifest(REPO) as { manifest: { assets: Record<string, { standIn?: unknown }> } };
    const table = shotTable(set, results, checkShots(results, manifest.assets));
    const doc = readFileSync(`${base}.md`, 'utf8').replace(/\r\n/g, '\n');
    expect(doc).toContain('Unflagged placeholders: **0**');
    expect(spliceTable(doc, table)).toBe(doc); // the committed table is exactly what the run wrote
  });
});
