/**
 * Villager work animations (assets/manifest.d/villager-work.json) and the
 * action -> animation map that wires them to what the sim says a villager is
 * doing (src/renderer/game-id.ts).
 *
 * The map is checked against the sim's own lists: every plan action id the
 * sim can emit (settlement MIND_ACTION_IDS) and every skill a villager can
 * practise at work (ALL_SKILLS). A new sim action or skill with no entry
 * fails here until someone decides what it looks like, even if that is idle.
 *
 * The art is derived from the base villager's real PixelLab chop, walk and
 * idle sheets by scripts/derive-villager-variant.js (the art budget is at its
 * 400-generation floor, docs/devlog/art-budget.md). Each checked-in sheet
 * must be exactly its recorded recipe applied to its source, stay on the
 * locked palette, and look clearly different from its source and from the
 * other work poses.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { decodePng, type DecodedPng } from '../../scripts/png-pixels.js';
import { readManifest } from '../../scripts/manifest-read.js';
import { deriveSheet } from '../../scripts/derive-villager-variant.js';
import { REPO, validate } from './manifest-fixture';
import { MIND_ACTION_IDS } from '../../src/sim/settlement.js';
import { ALL_SKILLS } from '../../src/sim/skills-social.js';
import {
  ACTION_ANIMATION,
  WORK_ANIMATION,
  WORK_ANIMATIONS,
  BASE_VILLAGER,
  VILLAGER_OUTFITS,
  resolveGameId,
} from '../../src/renderer/game-id.js';
import { villagerAnimation } from '../../src/renderer/art.js';
import type { PlaceEntity } from '../../src/renderer/frame.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { init, tick } from '../../src/worker/lifecycle.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { streamRenderState } from '../../src/worker/render-state.js';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const manifest: Json = readManifest(REPO).manifest!;
const fragment: Json = JSON.parse(readFileSync(join(REPO, 'assets', 'manifest.d', 'villager-work.json'), 'utf8'));
const palette = new Set<string>(JSON.parse(readFileSync(join(REPO, 'assets', 'style', 'palette.json'), 'utf8')).colors);
const entry = (key: string): Json => manifest.assets[key];
const sheet = (key: string): DecodedPng => decodePng(readFileSync(join(REPO, entry(key).file)));
const hex = (img: DecodedPng, i: number) =>
  '#' + [0, 1, 2].map((j) => img.rgba[i + j].toString(16).padStart(2, '0')).join('');

/** Adults who work: every outfit plus the elder. Children and the sick fall
 *  back to their own idle (game-id candidateKeys). */
const WORKERS = [...VILLAGER_OUTFITS.male, ...VILLAGER_OUTFITS.female, 'villager_elder'];
const FRAGMENT_KEYS = Object.keys(fragment.assets);

describe('action -> animation map covers the sim', () => {
  it('reads a non-empty action list from the sim', () => {
    expect(MIND_ACTION_IDS.length).toBeGreaterThanOrEqual(10);
    expect(MIND_ACTION_IDS).toContain('work at job');
  });

  it.each([...MIND_ACTION_IDS])('sim action "%s" has an animation or an explicit idle', (action) => {
    expect(Object.keys(ACTION_ANIMATION)).toContain(action);
  });

  it('has no entry for an action the sim never emits (besides the feed\'s own "idle")', () => {
    const emitted = new Set<string>([...MIND_ACTION_IDS, 'idle']);
    expect(Object.keys(ACTION_ANIMATION).filter((a) => !emitted.has(a))).toEqual([]);
  });

  it.each([...ALL_SKILLS])('work skill "%s" has a work animation or an explicit idle', (skill) => {
    expect(Object.keys(WORK_ANIMATION)).toContain(skill);
  });

  it('draws the visible work the brief asks for with distinct poses', () => {
    expect(WORK_ANIMATION.woodcutting).toBe('chop');
    expect(WORK_ANIMATION.building).toBe('build');
    expect(WORK_ANIMATION.farming).toBe('farm');
    expect(ACTION_ANIMATION['forage for food']).toBe('gather');
    expect(new Set(WORK_ANIMATIONS).size).toBe(WORK_ANIMATIONS.length);
    for (const a of ['chop', 'build', 'farm', 'gather', 'carry']) expect(WORK_ANIMATIONS).toContain(a);
  });

  it.each(WORKERS.flatMap((v) => WORK_ANIMATIONS.map((a) => [v, a])))(
    '%s %s has its own art (no fallback)',
    (variant, action) => {
      const key = `animation/${variant}/${action}`;
      expect(resolveGameId((k) => k in manifest.assets, { kind: 'animation', variant, action })).toBe(key);
    },
  );
});

describe('villagerAnimation picks the pose from the sim state', () => {
  const v = (over: Partial<PlaceEntity>): PlaceEntity => ({
    id: 1, kind: 'villager', tx: 5, ty: 5, prevTx: 5, prevTy: 5, season: 'Summer', direction: 0, action: 'idle', ...over,
  });

  it('works at its job with the pose of the skill it practises', () => {
    expect(villagerAnimation(v({ action: 'work at job', work: 'woodcutting' }))).toBe('chop');
    expect(villagerAnimation(v({ action: 'work at job', work: 'building' }))).toBe('build');
    expect(villagerAnimation(v({ action: 'work at job', work: 'farming' }))).toBe('farm');
  });

  it('gathers while foraging and idles while resting or eating', () => {
    expect(villagerAnimation(v({ action: 'forage for food' }))).toBe('gather');
    expect(villagerAnimation(v({ action: 'sleep at home' }))).toBe('idle');
    expect(villagerAnimation(v({ action: 'eat stored food' }))).toBe('idle');
  });

  it('walks when it moved, and carries when it moved with a load', () => {
    expect(villagerAnimation(v({ action: 'work at job', work: 'farming', prevTx: 4 }))).toBe('walk');
    expect(villagerAnimation(v({ action: 'go home', prevTy: 4, carrying: true }))).toBe('carry');
  });

  it('idles for an action or skill it does not know, and for work with no skill', () => {
    expect(villagerAnimation(v({ action: 'juggle' }))).toBe('idle');
    expect(villagerAnimation(v({ action: 'work at job', work: 'juggling' }))).toBe('idle');
    expect(villagerAnimation(v({ action: 'work at job' }))).toBe('idle');
  });
});

describe('the worker streams what villagers do to the renderer', () => {
  it('each villager carries its plan action, work skill and load, and the feed keeps them', () => {
    init(42);
    // A fresh camp has no buildings, so no jobs. By day 40 seed 42 has a
    // bakery and a dairy standing, and their workers have trades.
    for (let t = 0; t < 40 * TICKS_PER_DAY; t++) tick();
    const s = streamRenderState();
    expect(s.villagers.length).toBeGreaterThan(0);
    for (const v of s.villagers) {
      expect([...MIND_ACTION_IDS, 'idle']).toContain(v.action);
      // the job's skill, or none while unemployed (drawn idle)
      if (v.work !== undefined) expect(ALL_SKILLS).toContain(v.work);
      expect(typeof v.carrying).toBe('boolean');
    }
    // the town has several kinds of job, so it shows several work poses
    const trades = new Set(s.villagers.map((v) => v.work).filter((w) => w !== undefined));
    expect(trades.size).toBeGreaterThan(1);
    const [v] = s.villagers;
    const e = buildEntities(s, 'Summer').find((x) => x.id === v.id)!;
    expect(e.work).toBe(v.work);
    expect(e.carrying).toBe(v.carrying);
  });
});

describe('deriveSheet work ops', () => {
  const O = [30, 26, 23, 255]; // #1e1a17
  const T = [181, 162, 138, 255]; // #b5a28a
  const make = (w: number, rows: string[]) => {
    const rgba = new Uint8Array(w * rows.length * 4);
    rows.forEach((r, y) => [...r].forEach((ch, x) => rgba.set(ch === 'O' ? O : ch === 'T' ? T : [0, 0, 0, 0], (y * w + x) * 4)));
    return { width: w, height: rows.length, rgba };
  };
  const draw = (rgba: Uint8Array, w: number, h: number) =>
    Array.from({ length: h }, (_, y) =>
      Array.from({ length: w }, (_, x) => {
        const i = (y * w + x) * 4;
        return rgba[i + 3] === 0 ? '.' : rgba[i] === 30 ? 'O' : 'T';
      }).join(''),
    );

  it('stamp draws a sprite at the cell top + dy, shifted dx and mirrored by facing', () => {
    const src = make(8, ['........', '...OO...', '...TT...', '...TT...', '...OO...', '........']);
    const ops = [{ op: 'stamp' as const, rows: ['OT'], colours: { O: '#1e1a17', T: '#b5a28a' }, top: 1, front: 2, side: -2 }];
    const front = deriveSheet(src, { frameWidth: 8, frameHeight: 6, frameCount: 1, directions: 1 }, [4, 4], ops);
    // top row of the body is 1, so the stamp lands on row 2, centred at x = 4 + 2
    expect(draw(front, 8, 6)[2]).toBe('...TTOT.');
    const twoDirs = { frameWidth: 8, frameHeight: 6, frameCount: 2, directions: 2, directionOrder: ['east', 'west'] };
    const body = ['........', '...OO...', '...TT...', '...TT...', '...OO...', '........'];
    const rows = draw(deriveSheet(make(8, [...body, ...body]), twoDirs, [4, 4], ops), 8, 12);
    // facing east the sprite sits 2 px behind (west of) the foot, facing west 2 px east, mirrored
    expect(rows[2]).toBe('.OTTT...');
    expect(rows[6 + 2]).toBe('...TTTO.');
  });

  it('map with beyond recolours only columns further than that from the foot (the tool, not the body)', () => {
    const src = make(8, ['........', 'TT.OO...', 'TT.TT...', '...TT...', '...OO...', '........']);
    const out = draw(deriveSheet(src, { frameWidth: 8, frameHeight: 6, frameCount: 1, directions: 1 }, [4, 4], [
      { op: 'map', beyond: 2, colours: { '#b5a28a': '#1e1a17' } },
    ]), 8, 6);
    expect(out.slice(1, 4)).toEqual(['OO.OO...', 'OO.TT...', '...TT...']);
  });

  it('sink with byFrame sinks each frame by its own amount (a bend that rises again)', () => {
    const one = ['....', '.OO.', '.TT.', '.TT.', '.OO.', '....'];
    const src = make(12, one.map((r) => r.repeat(3)));
    const fd = { frameWidth: 4, frameHeight: 6, frameCount: 3, directions: 1 };
    const out = draw(deriveSheet(src, fd, [2, 4], [{ op: 'sink', above: 2, by: 0, byFrame: [0, 1, 2], lean: 0 }]), 12, 6);
    const frame = (c: number) => out.map((r) => r.slice(c * 4, c * 4 + 4));
    expect(frame(0)).toEqual(one);
    expect(frame(1)).toEqual(['....', '....', '.OO.', '.TT.', '.OO.', '....']);
    expect(frame(2)).toEqual(['....', '....', '.TT.', '.OO.', '.OO.', '....']);
  });
});

describe('villager work art', () => {
  it('passes npm run validate-art', () => {
    expect(validate(REPO).out).toContain('manifest OK');
  });

  it('the fragment registers only villager work animations', () => {
    for (const key of FRAGMENT_KEYS) {
      expect(key).toMatch(/^animation\/villager_[a-z]+\/[a-z]+$/);
      expect(WORK_ANIMATIONS).toContain(key.split('/')[2]);
    }
  });

  it.each(FRAGMENT_KEYS)('%s is exactly its recorded recipe applied to its PixelLab source', (key) => {
    const e = entry(key);
    const d = e.derivation;
    expect(d.script).toBe('scripts/derive-villager-variant.js');
    const from = entry(d.from);
    expect(from, `${key}: source ${d.from}`).toBeDefined();
    expect(e.pixellab.tool).toBe('animate_character');
    expect(e.pixellab.chargedGenerations).toBe(0);
    expect(e.anchor).toEqual(from.anchor);
    expect({ ...e.frameData, animations: undefined }).toEqual({ ...from.frameData, animations: undefined });
    expect(Object.keys(e.frameData.animations)).toEqual([key.split('/')[2]]);
    const want = deriveSheet(sheet(d.from), from.frameData, from.anchor, d.ops);
    expect(Buffer.from(sheet(key).rgba).equals(Buffer.from(want))).toBe(true);
  });

  it.each(FRAGMENT_KEYS)('%s draws only locked palette colours', (key) => {
    const img = sheet(key);
    const off = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4) if (img.rgba[i + 3] > 0 && !palette.has(hex(img, i))) off.add(hex(img, i));
    expect([...off]).toEqual([]);
  });

  /** Share of pixels (opaque in either) that differ between two same-size sheets. */
  const difference = (a: DecodedPng, b: DecodedPng) => {
    let diff = 0, any = 0;
    for (let i = 0; i < a.rgba.length; i += 4) {
      if (a.rgba[i + 3] === 0 && b.rgba[i + 3] === 0) continue;
      any++;
      if (a.rgba[i + 3] !== b.rgba[i + 3] || a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1] || a.rgba[i + 2] !== b.rgba[i + 2]) diff++;
    }
    return diff / any;
  };

  const POSES = ['build', 'farm', 'gather'].map((a) => `animation/${BASE_VILLAGER}/${a}`);

  it.each(POSES)('%s looks clearly different from the sheet it was made from', (key) => {
    expect(difference(sheet(key), sheet(entry(key).derivation.from))).toBeGreaterThan(0.15);
  });

  it('carry adds a sack (40+ changed pixels) to every frame of every direction of the walk', () => {
    const key = `animation/${BASE_VILLAGER}/carry`;
    const fd = entry(key).frameData;
    const [a, b] = [sheet(key), sheet(entry(key).derivation.from)];
    const cols = fd.frameCount / fd.directions;
    for (let r = 0; r < fd.directions; r++) {
      for (let c = 0; c < cols; c++) {
        let changed = 0;
        for (let y = 0; y < fd.frameHeight; y++) {
          for (let x = 0; x < fd.frameWidth; x++) {
            const i = ((r * fd.frameHeight + y) * a.width + c * fd.frameWidth + x) * 4;
            if (a.rgba[i + 3] !== b.rgba[i + 3] || a.rgba[i] !== b.rgba[i] || a.rgba[i + 1] !== b.rgba[i + 1]) changed++;
          }
        }
        expect(changed, `direction ${r} frame ${c}`).toBeGreaterThanOrEqual(40);
      }
    }
  });

  it('build and gather (both from the idle) differ from each other', () => {
    const [a, b] = [sheet(`animation/${BASE_VILLAGER}/build`), sheet(`animation/${BASE_VILLAGER}/gather`)];
    expect([a.width, a.height]).toEqual([b.width, b.height]);
    expect(difference(a, b)).toBeGreaterThan(0.15);
  });

  it('build is its own hammer stroke, not the axe swing: from idle, with the hammer moving frame to frame', () => {
    const key = `animation/${BASE_VILLAGER}/build`;
    const e = entry(key);
    expect(e.derivation.from).toBe(`animation/${BASE_VILLAGER}/idle`);
    const fd = e.frameData;
    const s = sheet(key);
    const cols = fd.frameCount / fd.directions;
    // Every frame of a direction differs from the next: raised, level, strike.
    for (let r = 0; r < fd.directions; r++) {
      for (let c = 0; c < cols; c++) {
        let changed = 0;
        const n = (c + 1) % cols;
        for (let y = 0; y < fd.frameHeight; y++) {
          for (let x = 0; x < fd.frameWidth; x++) {
            const i = ((r * fd.frameHeight + y) * s.width + c * fd.frameWidth + x) * 4;
            const j = ((r * fd.frameHeight + y) * s.width + n * fd.frameWidth + x) * 4;
            if (s.rgba[i + 3] !== s.rgba[j + 3] || s.rgba[i] !== s.rgba[j]) changed++;
          }
        }
        expect(changed, `direction ${r} frame ${c} -> ${n}`).toBeGreaterThanOrEqual(15);
      }
    }
  });
});
