/**
 * The HUD's population breakdown and stock row (BRIEF, "What the screen tells
 * you at a glance"): every figure against the live settlement, read through
 * its own API rather than through the render state the HUD is given.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { villagers } from '../../src/worker/handlers.js';
import { init, tick } from '../../src/worker/lifecycle.js';
import { StreamDecoder, StreamEncoder, renderState, type SimRenderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';
import { hudStocks, hudStatus } from '../../src/renderer/hud.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import simData from '../../data/tuning.js';

const MATERIALS = ['log', 'plank', 'stone', 'iron'];

/** The number after `label` in a HUD row. */
function figure(row: string, label: string): number {
  const m = new RegExp(`\\b${label} (\\d+)`).exec(row);
  if (!m) throw new Error(`no "${label}" in: ${row}`);
  return Number(m[1]);
}

/** What the settlement itself holds and who lives in it. */
function town() {
  const settlement = ww.settlement!;
  const stocks = settlement.getBoardKnowledge().stocks;
  const stock = (id: string): number => stocks.get(id) ?? 0;
  // The inspector's and age pyramid's records; getVillagers() has no newborns.
  const childDays = simData.lifecycle.childMaxYears * 360;
  const living = villagers().filter((v) => !v.dead);
  return {
    stock,
    food: settlement.getFood() + simData.items.filter((i) => i.edible).reduce((kg, i) => kg + stock(i.id), 0),
    population: settlement.getPopulation(),
    children: living.filter((v) => v.ageDays < childDays).length,
    adults: living.filter((v) => v.ageDays >= childDays).length,
  };
}

function expectRowsMatchTown(s: SimRenderState): void {
  const t = town();
  const people = /(\d+) people \((\d+) adults?, (\d+) child(?:ren)?\)/.exec(hudStatus(s, 0));
  expect(people?.slice(1).map(Number)).toEqual([t.population, t.adults, t.children]);
  expect(t.adults + t.children).toBe(t.population);

  const row = hudStocks(s)!;
  expect(figure(row, 'food')).toBe(Math.round(t.food));
  expect(figure(row, 'firewood')).toBe(Math.round(t.stock('firewood')));
  for (const id of MATERIALS) expect(figure(row, id), id).toBe(Math.round(t.stock(id)));
  expect(figure(row, 'building materials')).toBe(Math.round(MATERIALS.reduce((kg, id) => kg + t.stock(id), 0)));
  expect(figure(row, 'tools')).toBe(Math.round(t.stock('tool')));
  expect(figure(row, 'clothing')).toBe(Math.round(t.stock('clothing')));
}

describe('HUD population and stocks against the live settlement, seed 42', () => {
  beforeAll(() => {
    init(42);
  });
  afterAll(() => {
    init(42);
  });

  it('at tick 0: the settlers and their cart', () => {
    const s = renderState({ trees: false });
    expectRowsMatchTown(s);
    // The cart's 120 kg of grain counts as food: the town eats it (FoodSystem).
    expect(figure(hudStocks(s)!, 'food')).toBe(Math.round(ww.settlement!.getFood()) + 120);
    expect(figure(hudStocks(s)!, 'firewood')).toBe(60);
  });

  it('reaches the page intact as a diff on the render stream', () => {
    const encoder = new StreamEncoder();
    const decoder = new StreamDecoder();
    decoder.decode(encoder.encode(renderState({ trees: false }), true));
    for (let t = 0; t < TICKS_PER_DAY; t++) tick();
    const received = decoder.decode(structuredClone(encoder.encode(renderState({ trees: false }), false)));
    expectRowsMatchTown(received);
  });

  // 18 months: the first children are born in Year 2 M4. The HUD read '27
  // people (20 adults, 0 children)' then, with the newborns left out.
  it('follows the town through a winter and its first births', () => {
    const rows = new Set<string>();
    for (let month = 0; month < 18; month++) {
      for (let t = 0; t < 30 * TICKS_PER_DAY; t++) tick();
      const s = renderState({ trees: false });
      expectRowsMatchTown(s);
      rows.add(hudStocks(s)!);
    }
    expect(rows.size).toBe(18); // the stocks moved every month
    expect(town().children).toBeGreaterThan(0);
  }, 120_000);
});
