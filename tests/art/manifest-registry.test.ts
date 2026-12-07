/**
 * The art manifest is a registry: assets/manifest.json holds only the shared
 * conventions (version, style lock, seasons); every piece of art registers
 * its entries in its own fragment, assets/manifest.d/<piece>.json. A new art
 * step adds a fragment file and never edits manifest.json.
 *
 * These tests drive the real composer (scripts/manifest-compose.js), the real
 * reader (scripts/manifest-read.js) and the real validator CLI.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { composeManifest } from '../../scripts/manifest-compose.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { REAL_ID, REPO, baseManifest, cleanupFixtures, fixture, png, validate, type Json } from './manifest-fixture';

afterEach(cleanupFixtures);

const tile = (file: string): Json => ({
  pixellab: { tool: 'create_isometric_tile', id: REAL_ID, params: { description: 'grass' } },
  file,
  anchor: [32, 32],
  frameData: { frameWidth: 64, frameHeight: 64, frameCount: 1, directions: 1, seasons: 1 },
});
const fragment = (assets: Record<string, Json>): Buffer => Buffer.from(JSON.stringify({ assets }));
const root = (): Json => {
  const m = baseManifest({});
  delete m.assets;
  return m;
};

describe('composeManifest', () => {
  it('merges every fragment into one assets map and records which fragment registered each key', () => {
    const r = composeManifest(root(), [
      { name: 'b.json', data: { assets: { 'terrain/dirt': tile('d.png') } } },
      { name: 'a.json', data: { assets: { 'terrain/grass': tile('g.png') } } },
    ]);
    expect(r.errors).toEqual([]);
    expect(Object.keys(r.manifest.assets).sort()).toEqual(['terrain/dirt', 'terrain/grass']);
    expect(r.manifest.assets['terrain/grass'].file).toBe('g.png');
    expect(r.sources).toEqual({ 'terrain/grass': 'a.json', 'terrain/dirt': 'b.json' });
    expect(r.manifest.style).toEqual(root().style);
  });

  it('is order-independent: fragments compose in name order', () => {
    const a = { name: 'a.json', data: { assets: { x: tile('a.png') } } };
    const b = { name: 'b.json', data: { assets: { y: tile('b.png') } } };
    expect(Object.keys(composeManifest(root(), [b, a]).manifest.assets)).toEqual(['x', 'y']);
  });

  it('rejects a key registered by two fragments, naming both', () => {
    const r = composeManifest(root(), [
      { name: 'one.json', data: { assets: { 'tree/pine': tile('1.png') } } },
      { name: 'two.json', data: { assets: { 'tree/pine': tile('2.png') } } },
    ]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('tree/pine');
    expect(r.errors[0]).toContain('one.json');
    expect(r.errors[0]).toContain('two.json');
  });

  it('rejects assets in the root manifest: there is one place to register art', () => {
    const r = composeManifest({ ...root(), assets: { x: tile('x.png') } }, []);
    expect(r.errors.join('\n')).toMatch(/manifest\.json.*assets.*manifest\.d/);
  });

  it.each([
    ['not an object', [1, 2]],
    ['no assets map', { other: {} }],
    ['assets not an object', { assets: [] }],
    ['an unknown top-level key', { assets: {}, style: {} }],
  ])('rejects a fragment with %s', (_label, data) => {
    const r = composeManifest(root(), [{ name: 'bad.json', data }]);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0]).toContain('bad.json');
  });
});

describe('validate-manifest with fragments', () => {
  it('validates entries from every fragment without any edit to manifest.json', () => {
    const dir = fixture(root(), {
      'assets/manifest.d/terrain.json': fragment({ 'terrain/grass': tile('assets/g.png') }),
      'assets/manifest.d/trees.json': fragment({ 'tree/pine': tile('assets/t.png') }),
      'assets/g.png': png(64, 64),
      'assets/t.png': png(64, 64),
    });
    const r = validate(dir);
    expect(r.out).toContain('manifest OK: 2 asset(s)');
    expect(r.status).toBe(0);
  });

  it('a broken entry in a newly added fragment fails, naming the fragment', () => {
    const dir = fixture(root(), {
      'assets/manifest.d/new-piece.json': fragment({ 'animal/deer': tile('assets/missing.png') }),
    });
    const r = validate(dir);
    expect(r.status).toBe(1);
    expect(r.out).toContain('assets["animal/deer"] (new-piece.json)');
    expect(r.out).toContain('missing');
  });

  it('fails on a duplicate key across fragments and on invalid fragment JSON', () => {
    const dup = fixture(root(), {
      'assets/manifest.d/a.json': fragment({ k: tile('assets/g.png') }),
      'assets/manifest.d/b.json': fragment({ k: tile('assets/g.png') }),
      'assets/g.png': png(64, 64),
    });
    expect(validate(dup).out).toMatch(/"k".*a\.json.*b\.json/);
    const broken = fixture(root(), { 'assets/manifest.d/broken.json': Buffer.from('{ not json') });
    const r = validate(broken);
    expect(r.status).toBe(1);
    expect(r.out).toContain('broken.json');
  });

  it('ignores non-JSON files in manifest.d (notes, editor files)', () => {
    const dir = fixture(root(), { 'assets/manifest.d/README.md': Buffer.from('# notes') });
    expect(validate(dir).status).toBe(0);
  });
});

describe('the checked-in registry', () => {
  it('manifest.json carries no assets: every entry lives in a manifest.d fragment', () => {
    const raw: Json = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.json'), 'utf8'));
    expect(raw).not.toHaveProperty('assets');
    const frags = readdirSync(join(REPO, 'assets', 'manifest.d')).filter((f) => f.endsWith('.json'));
    expect(frags.length).toBeGreaterThan(0);
  });

  it('composes the vertical slice from its fragments', () => {
    const r = readManifest(REPO);
    expect(r.errors).toEqual([]);
    expect(r.sources['animation/villager_base/walk']).toBe('villager-slice.json');
    expect(r.sources['building/tent/active/Summer']).toBe('world-slice.json');
    // Every fragment's entries, and nothing else (a fixed total broke each time a step added art).
    const dir = join(REPO, 'assets', 'manifest.d');
    const fragmentKeys = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .flatMap((f) => Object.keys(JSON.parse(readFileSync(join(dir, f), 'utf8')).assets));
    expect(fragmentKeys.length).toBeGreaterThan(12);
    expect(Object.keys(r.manifest?.assets ?? {}).sort()).toEqual(fragmentKeys.sort());
  });
});
