import { describe, it, expect } from 'vitest';
import { parseUrlParams, startSpeed, targetTick } from '../../src/renderer/url-params.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

describe('parseUrlParams', () => {
  it('defaults to seed 42, no fast-forward, no selection, no panel, no debug', () => {
    const { params, errors } = parseUrlParams('');
    expect(errors).toEqual([]);
    expect(params).toEqual({
      seed: 42,
      day: null,
      hour: null,
      select: null,
      panel: null,
      debug: [],
      bench: null,
      speed: null,
    });
  });

  it('reads bench=<villagers> for the performance bench world', () => {
    expect(parseUrlParams('bench=500').params.bench).toBe(500);
    expect(parseUrlParams('bench=1').params.bench).toBe(1);
    expect(parseUrlParams('bench=5000').params.bench).toBe(5000);
  });

  it('rejects a bench size that is not 1..5000 villagers, naming the param', () => {
    for (const raw of ['0', '-5', 'abc', '5001', '2.5', '']) {
      const { params, errors } = parseUrlParams(`bench=${raw}`);
      expect(params.bench).toBeNull();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`bench=${raw}`);
    }
  });

  it('accepts a leading "?" and reads seed, day and hour', () => {
    const { params, errors } = parseUrlParams('?seed=7&day=200&hour=12');
    expect(errors).toEqual([]);
    expect(params.seed).toBe(7);
    expect(params.day).toBe(200);
    expect(params.hour).toBe(12);
  });

  it('parses every selection kind', () => {
    expect(parseUrlParams('select=villager:3').params.select).toEqual({ kind: 'villager', id: 3 });
    expect(parseUrlParams('select=animal:12').params.select).toEqual({ kind: 'animal', id: 12 });
    expect(parseUrlParams('select=building:0').params.select).toEqual({ kind: 'building', id: 0 });
    expect(parseUrlParams('select=tile:10,20').params.select).toEqual({ kind: 'tile', x: 10, y: 20 });
    expect(parseUrlParams('select=tree:4,5').params.select).toEqual({ kind: 'tree', x: 4, y: 5 });
  });

  it('reads the open panel', () => {
    expect(parseUrlParams('panel=statistics').params.panel).toBe('statistics');
    expect(parseUrlParams('panel=chronicle').params.panel).toBe('chronicle');
  });

  it('reads debug overlays as a comma list, and "all" as every overlay', () => {
    expect(parseUrlParams('debug=fertility,disease').params.debug).toEqual(['fertility', 'disease']);
    expect(parseUrlParams('debug=all').params.debug).toHaveLength(8);
  });

  it.each([
    ['seed=abc', 'seed'],
    ['seed=1.5', 'seed'],
    ['day=-1', 'day'],
    ['day=2x', 'day'],
    ['hour=24', 'hour'],
    ['hour=-1', 'hour'],
    ['hour=1.5', 'hour'],
    ['select=villager', 'select'],
    ['select=villager:x', 'select'],
    ['select=dragon:1', 'select'],
    ['select=tile:3', 'select'],
    ['panel=kitchen', 'panel'],
    ['debug=fertility,nonsense', 'debug'],
    ['day=99999999999999999999999', 'day'],
    [`day=${'9'.repeat(400)}`, 'day'],
    ['seed=99999999999999999999999', 'seed'],
  ])('rejects %s with an error naming %s and falls back to the default', (query, key) => {
    const { params, errors } = parseUrlParams(query);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(key);
    const defaults = parseUrlParams('').params;
    expect(params[key as keyof typeof params]).toEqual(defaults[key as keyof typeof defaults]);
  });

  it('keeps valid params when another one is invalid', () => {
    const { params, errors } = parseUrlParams('seed=9&hour=99&day=3');
    expect(errors).toHaveLength(1);
    expect(params.seed).toBe(9);
    expect(params.day).toBe(3);
    expect(params.hour).toBeNull();
  });
});

describe('targetTick', () => {
  it('is null when neither day nor hour is given (no fast-forward)', () => {
    expect(targetTick(parseUrlParams('seed=3').params)).toBeNull();
  });

  it('is the first tick of the day at hour 0', () => {
    expect(targetTick(parseUrlParams('day=100').params)).toBe(100 * TICKS_PER_DAY);
  });

  it('adds the hour as a fraction of the day', () => {
    expect(targetTick(parseUrlParams('day=200&hour=12').params)).toBe(200 * TICKS_PER_DAY + TICKS_PER_DAY / 2);
  });

  it('treats an hour without a day as that hour of day 0', () => {
    expect(targetTick(parseUrlParams('hour=6').params)).toBe(TICKS_PER_DAY / 4);
  });
});

describe('speed and startSpeed', () => {
  it('reads speed=<multiplier> for each clock speed', () => {
    for (const s of [0, 1, 3, 10, 30, 100]) {
      const { params, errors } = parseUrlParams(`speed=${s}`);
      expect(errors).toEqual([]);
      expect(params.speed).toBe(s);
    }
  });

  it('rejects a speed the clock does not have, naming the param', () => {
    for (const raw of ['2', '-1', 'fast', '', '1000']) {
      const { params, errors } = parseUrlParams(`speed=${raw}`);
      expect(params.speed).toBeNull();
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`speed=${raw}`);
    }
  });

  it('a requested date opens paused, so a still screenshot shows that moment', () => {
    expect(startSpeed(parseUrlParams('day=495&hour=10').params)).toBe(0);
  });

  it('no date runs at 1x', () => {
    expect(startSpeed(parseUrlParams('seed=3').params)).toBe(1);
  });

  it('speed= overrides the default, so a watched date keeps running after the fast-forward', () => {
    expect(startSpeed(parseUrlParams('day=495&hour=10&speed=3').params)).toBe(3);
    expect(startSpeed(parseUrlParams('speed=0').params)).toBe(0);
  });
});
