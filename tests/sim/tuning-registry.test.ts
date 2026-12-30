/**
 * The tuning registry (data/tuning.ts): every piece of the game keeps its own
 * numbers in data/tuning.d/<piece>.json, and nobody edits data/sim.json.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeTuning } from '../../data/compose-tuning.js';
import * as pieces from '../../data/tuning.d/index.js';
import tuning from '../../data/tuning.js';

const DATA = resolve(__dirname, '..', '..', 'data');
const readJson = (...path: string[]): unknown => JSON.parse(readFileSync(join(DATA, ...path), 'utf8'));
const files = readdirSync(join(DATA, 'tuning.d')).filter((f) => f.endsWith('.json'));

/** Every single value in `value`, as "path=json"; goods, buildings and recipes one by one. */
function leaves(value: unknown, path = ''): string[] {
  if (['items', 'buildings', 'economy.recipes'].includes(path))
    return (value as unknown[]).map((entry) => `${path}[]=${JSON.stringify(entry)}`);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return [`${path}=${JSON.stringify(value)}`];
  return Object.entries(value).flatMap(([key, v]) => leaves(v, path === '' ? key : `${path}.${key}`));
}

describe('composeTuning', () => {
  it('adds a new section, a value in a shared section and an entry in a shared list', () => {
    const base = {
      needs: { food: { groups: ['grain'] } },
      items: [{ id: 'grain', calories: 300 }],
      economy: { recipes: [{ outputId: 'flour', inputs: { grain: 2 } }] },
    };
    const piece = {
      rats: { bitePerDay: 0.1 },
      needs: { food: { minimum: 2 } },
      items: [{ id: 'cider', calories: 50, comfort: true }],
      economy: { recipes: [{ outputId: 'cider', inputs: { fruit: 3 } }] },
    };
    const merged = composeTuning<typeof base | typeof piece>(base, piece);
    expect(merged).toEqual({
      needs: { food: { groups: ['grain'], minimum: 2 } },
      economy: {
        recipes: [
          { outputId: 'flour', inputs: { grain: 2 } },
          { outputId: 'cider', inputs: { fruit: 3 } },
        ],
      },
      items: [
        { id: 'grain', calories: 300 },
        { id: 'cider', calories: 50, comfort: true },
      ],
      rats: { bitePerDay: 0.1 },
    });
    // Typed as merged, with a key only some entries have left optional.
    const bite: number = merged.rats.bitePerDay;
    const comforts: (boolean | undefined)[] = merged.items.map((item) => item.comfort);
    expect([bite, ...comforts]).toEqual([0.1, undefined, true]);
  });

  it('leaves the pieces it is given as they were', () => {
    const base = { needs: { hunger: 1 }, items: [{ id: 'a' }] };
    composeTuning<object>(base, { needs: { thirst: 2 }, items: [{ id: 'b' }] });
    expect(base).toEqual({ needs: { hunger: 1 }, items: [{ id: 'a' }] });
  });

  it.each([
    ['a number', { needs: { hunger: 1 } }, { needs: { hunger: 1 } }, 'needs.hunger'],
    ['a plain list', { needs: { mealHours: [7] } }, { needs: { mealHours: [12] } }, 'needs.mealHours'],
    ['a section and a number', { needs: { hunger: 1 } }, { needs: 3 }, 'needs'],
    ['a good', { items: [{ id: 'ale' }] }, { items: [{ id: 'ale' }] }, 'items[ale]'],
    ['a recipe', { recipes: [{ outputId: 'ale' }] }, { recipes: [{ outputId: 'ale' }] }, 'recipes[ale]'],
  ])('refuses %s given twice, naming it', (_what, base, piece, path) => {
    expect(() => composeTuning<object>(base, piece)).toThrow(`tuning ${path} is given twice`);
  });

  it.each([
    ['the first list of its name', [{ economy: { recipes: [{ outputId: 'ale' }, { outputId: 'ale' }] } }]],
    ['a list joined to another', [{ items: [{ id: 'malt' }] }, { items: [{ id: 'ale' }, { id: 'ale' }] }]],
  ])('refuses an entry given twice in one file, in %s', (_where, given) => {
    expect(() => composeTuning<object>(...given)).toThrow(/\[ale\] is given twice/);
  });

  it.each([
    ['among named ones', [{ id: 'ale' }, { Id: 'cider' }]],
    ['all on its own', [{ Id: 'cider' }]],
  ])('says which entry of a joined list has no name, %s', (_where, items) => {
    const base = { items: [{ id: 'malt' }] };
    expect(() => composeTuning<object>(base, { items })).toThrow('tuning items: {"Id":"cider"} has no id or outputId');
  });

  it('joins a list a piece leaves empty', () => {
    const one = { items: [{ id: 'malt' }] };
    const none = { items: [] as { id: string }[] };
    expect(composeTuning<typeof one | typeof none>(one, none)).toEqual(one);
    expect(composeTuning<typeof one | typeof none>(none, one)).toEqual(one);
  });
});

describe('the game tuning', () => {
  it('has a line in data/tuning.d/index.ts for every file there', () => {
    const registered = Object.values(pieces).map((piece) => JSON.stringify(piece));
    const missing = files.filter((f) => !registered.includes(JSON.stringify(readJson('tuning.d', f))));
    expect(missing).toEqual([]);
    expect(registered).toHaveLength(files.length);
  });

  it('is exactly what data/sim.json and the files in data/tuning.d say', () => {
    const said = [readJson('sim.json'), ...files.map((f) => readJson('tuning.d', f))].flatMap((v) => leaves(v));
    expect(leaves(tuning).sort()).toEqual(said.sort());
  });

  it('keeps in data/sim.json only what the pieces share', () => {
    const shared = readJson('sim.json') as Record<string, object>;
    expect(Object.keys(shared)).toEqual([
      'calendar',
      'seasons',
      'settlement',
      'workLoads',
      'lifecycle',
      'villager',
      'items',
      'stonework',
    ]);
    expect((shared.items as { id: string; category: string }[]).filter((i) => i.category === 'food')).toEqual([]);
    expect(Object.keys(shared.settlement)).toEqual([
      'startingPopulation',
      'startingFood',
      'startingFarms',
      'startingHouses',
    ]);
    expect(Object.keys(shared.lifecycle)).toEqual(['maxAgeYears', 'infantMaxYears', 'childMaxYears', 'elderMinYears']);
  });
});
