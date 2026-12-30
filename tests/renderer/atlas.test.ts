import { describe, it, expect } from 'vitest';
import simData from '../../data/tuning.js';
import { ANIMAL_SPECIES } from '../../src/sim/animals.js';
import {
  layoutAtlas,
  placeholderFrameName,
  placeholderSpecs,
  drawPlaceholderAtlas,
  type PlaceholderSpec,
} from '../../src/renderer/atlas.js';
import { SEASONS, type PlaceEntity } from '../../src/renderer/frame.js';
import { TREE_STAGE_NAMES } from '../../src/renderer/sim-feed.js';
import { makeFake2dContext } from './fake-canvas.js';

const specs = placeholderSpecs();
const byName = new Map<string, PlaceholderSpec>(specs.map((s) => [s.name, s]));

function entity(over: Partial<PlaceEntity>): PlaceEntity {
  return { id: 1, kind: 'villager', tx: 0, ty: 0, season: 'Summer', direction: 0, action: 'idle', ...over };
}

function specFor(e: PlaceEntity): PlaceholderSpec {
  const name = placeholderFrameName(e);
  const spec = byName.get(name);
  if (!spec) throw new Error(`no placeholder frame ${name}`);
  return spec;
}

const buildingTypes = simData.buildings.map((b) => b.id);
const livestock = simData.livestock.species.map((s) => s.id);
const allSpecies = [...ANIMAL_SPECIES, ...livestock];
/** Every stage key SimFeed can hand the renderer (building state machine). */
const stages = ['planned', 'cleared', 'materials', 'under-construction', 'active', 'damaged', 'abandoned', 'ruin'];

const building = (buildingType: string, stage = 'active') =>
  entity({ kind: 'building', buildingType, stage, action: '' });

describe('placeholder atlas: every entity the sim has is drawable and readable', () => {
  it('has a frame for every building type in data/sim.json at every construction stage', () => {
    expect(buildingTypes.length).toBeGreaterThan(20);
    for (const t of buildingTypes) {
      for (const stage of stages) {
        expect(byName.has(placeholderFrameName(building(t, stage))), `${t} ${stage}`).toBe(true);
      }
    }
  });

  it('gives each building type its own frame and roof colour', () => {
    const names = buildingTypes.map((t) => placeholderFrameName(building(t)));
    expect(new Set(names).size).toBe(buildingTypes.length);
    const roofs = buildingTypes.map((t) => specFor(building(t)).colour);
    expect(new Set(roofs).size).toBe(buildingTypes.length);
  });

  it('sizes a building by its footprint: a 2x2 house is wider than a 1x1 woodcutter', () => {
    const fp = (id: string) => simData.buildings.find((b) => b.id === id)!.footprint.length;
    expect(fp('woodenHouse')).toBe(4);
    expect(fp('woodcutter')).toBe(1);
    expect(specFor(building('woodenHouse')).w).toBe(2 * specFor(building('woodcutter')).w);
  });

  it('shows construction: outline when planned, half height under construction, full when built', () => {
    const planned = specFor(building('storehouse', 'planned'));
    const site = specFor(building('storehouse', 'under-construction'));
    const built = specFor(building('storehouse', 'active'));
    expect(planned.style).toBe('outline');
    expect(built.style).toBe('solid');
    expect(site.wallHeight).toBeGreaterThan(0);
    expect(site.wallHeight).toBeCloseTo(built.wallHeight! / 2, 0);
    expect(site.h).toBeLessThan(built.h);
  });

  it('draws tents as tents, not as boxes', () => {
    expect(specFor(building('tent')).shape).toBe('tent');
    expect(specFor(building('woodcutter')).shape).toBe('box');
  });

  it('grows trees taller with each age stage', () => {
    const heights = TREE_STAGE_NAMES.map((stage) => specFor(entity({ kind: 'tree', stage, action: '' })).h);
    for (let i = 1; i < heights.length; i++) expect(heights[i]).toBeGreaterThan(heights[i - 1]);
  });

  it('colours trees by season', () => {
    const colours = SEASONS.map(
      (season) => specFor(entity({ kind: 'tree', stage: 'mature', season, action: '' })).colour,
    );
    expect(new Set(colours).size).toBe(SEASONS.length);
  });

  it('gives every wild and livestock species its own shape or colour', () => {
    expect(allSpecies.length).toBe(8);
    const looks = allSpecies.map((species) => {
      const s = specFor(entity({ kind: 'animal', species }));
      return `${s.colour}:${s.w}x${s.h}`;
    });
    expect(new Set(looks).size).toBe(allSpecies.length);
  });

  it('draws children smaller than adults, both as upright figures', () => {
    const adult = specFor(entity({ kind: 'villager' }));
    const child = specFor(entity({ kind: 'villager', child: true }));
    expect(adult.h).toBeGreaterThan(adult.w);
    expect(child.h).toBeLessThan(adult.h);
  });

  it('falls back to a generic marker for an unknown subtype instead of failing', () => {
    expect(byName.has(placeholderFrameName(building('noSuchBuilding')))).toBe(true);
    expect(byName.has(placeholderFrameName(entity({ kind: 'animal', species: 'dragon' })))).toBe(true);
  });

  it('packs every frame inside the atlas without overlaps, with the foot inside the frame', () => {
    const layout = layoutAtlas(specs);
    const rects = specs.map((s) => ({ name: s.name, ...layout.frames[s.name] }));
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(layout.width);
      expect(r.y + r.h).toBeLessThanOrEqual(layout.height);
    }
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${a.name} overlaps ${b.name}`).toBe(false);
      }
    }
    for (const s of specs) {
      expect(s.foot[0]).toBeGreaterThanOrEqual(0);
      expect(s.foot[0]).toBeLessThanOrEqual(s.w);
      expect(s.foot[1]).toBeLessThanOrEqual(s.h + 1);
    }
  });

  it('draws every frame onto the canvas', () => {
    const ctx = makeFake2dContext();
    let fills = 0;
    ctx.fill = () => {
      fills += 1;
    };
    ctx.fillRect = () => {
      fills += 1;
    };
    const { frames } = drawPlaceholderAtlas(ctx as unknown as CanvasRenderingContext2D, specs);
    expect(Object.keys(frames).sort()).toEqual(specs.map((s) => s.name).sort());
    expect(fills).toBeGreaterThan(specs.length);
  });
});
