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
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const REPO = resolve(__dirname, '..');
const SCRIPT = join(REPO, 'scripts', 'validate-manifest.js');
const REAL_ID = '3f2a9c4e-1b7d-4e8a-9c21-5d6e7f809a1b';

type Json = Record<string, unknown>;

/** Minimal valid RGBA PNG of the given size (transparent pixels). */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height); // filter byte 0 per row
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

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

function baseManifest(assets: Record<string, Json>): Json {
  return {
    version: 1,
    style: { view: 'high top-down', tileSize: [64, 32], anchor: 'foot' },
    seasons: ['Spring', 'Summer', 'Autumn', 'Winter'],
    assets,
  };
}

const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

/** Write a fixture root: the manifest plus files (path -> bytes). */
function fixture(manifest: Json, files: Record<string, Buffer>): string {
  const root = mkdtempSync(join(tmpdir(), 'manifest-validate-'));
  roots.push(root);
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'manifest.json'), JSON.stringify(manifest, null, 2));
  for (const [rel, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), bytes);
  }
  return root;
}

function validate(root: string): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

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
  it('passes the checked-in empty manifest', () => {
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
