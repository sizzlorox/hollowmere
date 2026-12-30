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
 * The art is real PixelLab art (task 50, 2026-12-21): each sheet is an
 * animate_character motion of the worker's own character, and carry is a walk
 * of a sack-carrying create_character_state of that character, so the sack is
 * there from the first frame. scripts/villager-manifest.js writes the entries
 * from assets/characters/villager/villager.spec.json. Each sheet must stay on
 * the locked palette and actually move, frame to frame, in every direction.
 *
 * deriveSheet (scripts/derive-villager-variant.js) made the stand-ins these
 * replaced; its unit tests stay while the script does.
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
import simData from '../../data/tuning.js';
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
    // What the fisher's and forager's huts are worked at (data/sim.json gathering).
    expect(simData.gathering.huts.fisherHut.work).toBe('fishing');
    expect(WORK_ANIMATION[simData.gathering.huts.fisherHut.work]).toBe('fish');
    expect(WORK_ANIMATION[simData.gathering.huts.foragerHut.work]).toBe('gather');
    expect(new Set(WORK_ANIMATIONS).size).toBe(WORK_ANIMATIONS.length);
    for (const a of ['chop', 'build', 'farm', 'gather', 'fish', 'carry']) expect(WORK_ANIMATIONS).toContain(a);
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
    id: 1,
    kind: 'villager',
    tx: 5,
    ty: 5,
    prevTx: 5,
    prevTy: 5,
    season: 'Summer',
    direction: 0,
    action: 'idle',
    ...over,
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

  it('carries on through a slow step, with no idle pose on the ticks it makes none', () => {
    expect(villagerAnimation(v({ action: 'idle', carrying: true, stepTicks: 1.56 }))).toBe('carry');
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
      // the job's skill or its hut's own work, or none while unemployed (drawn idle)
      if (v.work !== undefined) expect([...ALL_SKILLS, 'fishing', 'foraging']).toContain(v.work);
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
    rows.forEach((r, y) =>
      [...r].forEach((ch, x) => rgba.set(ch === 'O' ? O : ch === 'T' ? T : [0, 0, 0, 0], (y * w + x) * 4)),
    );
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
    const ops = [
      { op: 'stamp' as const, rows: ['OT'], colours: { O: '#1e1a17', T: '#b5a28a' }, top: 1, front: 2, side: -2 },
    ];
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
    const out = draw(
      deriveSheet(
        src,
        { frameWidth: 8, frameHeight: 6, frameCount: 1, directions: 1 },
        [4, 4],
        [{ op: 'map', beyond: 2, colours: { '#b5a28a': '#1e1a17' } }],
      ),
      8,
      6,
    );
    expect(out.slice(1, 4)).toEqual(['OO.OO...', 'OO.TT...', '...TT...']);
  });

  it('sink with byFrame sinks each frame by its own amount (a bend that rises again)', () => {
    const one = ['....', '.OO.', '.TT.', '.TT.', '.OO.', '....'];
    const src = make(
      12,
      one.map((r) => r.repeat(3)),
    );
    const fd = { frameWidth: 4, frameHeight: 6, frameCount: 3, directions: 1 };
    const out = draw(
      deriveSheet(src, fd, [2, 4], [{ op: 'sink', above: 2, by: 0, byFrame: [0, 1, 2], lean: 0 }]),
      12,
      6,
    );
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

  /** The character a worker's walk animates: the one its work must animate too. */
  const ownCharacter = (variant: string): string =>
    variant === BASE_VILLAGER
      ? entry('character/villager_base').pixellab.id
      : entry(`animation/${variant}/walk`).pixellab.characterId;

  it.each(FRAGMENT_KEYS)("%s is a paid PixelLab animation of the worker's own character", (key) => {
    const [, variant, action] = key.split('/');
    const e = entry(key);
    expect(e.derivation).toBeUndefined();
    expect(e.pixellab.tool).toBe('animate_character');
    expect(e.pixellab.chargedGenerations).toBeGreaterThan(0);
    expect(Object.keys(e.frameData.animations)).toEqual([action]);
    if (action === 'carry') {
      // A sack-carrying state of the worker, so the sack is there in every frame.
      expect(e.pixellab.character.tool).toBe('create_character_state');
      expect(e.pixellab.character.sourceId).toBe(ownCharacter(variant));
      expect(e.pixellab.character.params.edit_description).toMatch(/sack/);
    } else if (action === 'fish') {
      // A state of the worker holding a rod, so the rod never pops into the loop.
      expect(e.pixellab.character.tool).toBe('create_character_state');
      expect(e.pixellab.character.sourceId).toBe(ownCharacter(variant));
      expect(e.pixellab.character.params.edit_description).toMatch(/fishing rod/);
    } else {
      expect(e.pixellab.characterId).toBe(ownCharacter(variant));
    }
  });

  it('no two work sheets share a PixelLab animation', () => {
    const ids = FRAGMENT_KEYS.map((k) => entry(k).pixellab.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it.each(FRAGMENT_KEYS)('%s draws only locked palette colours', (key) => {
    const img = sheet(key);
    const off = new Set<string>();
    for (let i = 0; i < img.rgba.length; i += 4)
      if (img.rgba[i + 3] > 0 && !palette.has(hex(img, i))) off.add(hex(img, i));
    expect([...off]).toEqual([]);
  });

  /** The burlap palette ramp the sack is drawn in. */
  const SACK = new Set(['#d4c4a8', '#b5a28a', '#988470', '#7a6857']);
  /** Sack-coloured pixels of every cell, in sheet order. */
  const sackPixels = (key: string) => {
    const fd = entry(key).frameData;
    const s = sheet(key);
    const out: number[] = [];
    for (let r = 0; r < fd.directions; r++) {
      for (let c = 0; c < fd.frameCount / fd.directions; c++) {
        let n = 0;
        for (let y = 0; y < fd.frameHeight; y++) {
          for (let x = 0; x < fd.frameWidth; x++) {
            const i = ((r * fd.frameHeight + y) * s.width + c * fd.frameWidth + x) * 4;
            if (s.rgba[i + 3] > 0 && SACK.has(hex(s, i))) n++;
          }
        }
        out.push(n);
      }
    }
    return out;
  };
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  it.each(WORKERS)(
    '%s carries a sack: more burlap than its own walk in every frame, and 40+ px more on average',
    (variant) => {
      // Seen from behind the sack overlaps the head, so it is counted by colour,
      // not by outline. An undyed tunic is burlap too (base, elder), hence the
      // per-frame floor is the walk's mean and the 40 px margin is on average.
      const walk = mean(sackPixels(`animation/${variant}/walk`));
      const carry = sackPixels(`animation/${variant}/carry`);
      carry.forEach((n, i) => expect(n, `cell ${i}`).toBeGreaterThan(walk));
      expect(mean(carry)).toBeGreaterThanOrEqual(walk + 40);
      // Laden steps are slower than the same villager's walk.
      expect(entry(`animation/${variant}/carry`).frameData.animations.carry.fps).toBeLessThan(
        entry(`animation/${variant}/walk`).frameData.animations.walk.fps,
      );
    },
  );

  it.each(FRAGMENT_KEYS)(
    '%s moves: in every direction most frames change from the last, and the stroke is big',
    (key) => {
      // A motion may hold a frame (the hoe resting in the soil); it may not freeze.
      const fd = entry(key).frameData;
      const s = sheet(key);
      const cols = fd.frameCount / fd.directions;
      for (let r = 0; r < fd.directions; r++) {
        const steps: number[] = [];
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
          steps.push(changed);
        }
        expect(steps.filter((d) => d >= 15).length, `direction ${r} moving steps of ${steps}`).toBeGreaterThanOrEqual(
          cols / 2,
        );
        expect(Math.max(...steps), `direction ${r} biggest step`).toBeGreaterThanOrEqual(40);
      }
    },
  );
});
