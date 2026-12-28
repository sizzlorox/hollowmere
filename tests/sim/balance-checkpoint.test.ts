import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  appendCheckpoint,
  checkpointReport,
  readCheckpoint,
  runBalanceParallel,
  type PerSeedResult,
} from '../../src/sim/balance.js';
import { M3_YEARS, reached40Within, acceptanceLines } from '../../src/sim/balance-report.js';

// The brief-scale run (50 seeds x 50 years, docs/devlog/29-acceptance-final.md) takes
// hours on four cores. A per-seed checkpoint lets it be stopped and resumed without
// losing finished seeds. These tests use hand-built results, so they run no sim.

const zeros = <K extends string>(keys: readonly K[]): Record<K, number> =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;

function fakeSeed(seed: number, years: number, extra: Partial<PerSeedResult> = {}): PerSeedResult {
  return {
    seed,
    years,
    yearsRun: years,
    initialPopulation: 8,
    initialFood: 100,
    population: 30 + seed,
    survived: true,
    survivedFirstWinter: true,
    reached40: false,
    yearReached40: null,
    peakPopulation: 30 + seed,
    deathsByCause: zeros([
      'starvation',
      'cold',
      'thirst',
      'health',
      'oldAge',
      'infant',
      'fire',
      'disease',
      'famine',
      'storm',
      'flood',
      'wolf',
      'blight',
      'livestock',
      'accident',
      'other',
    ] as const),
    food: 0,
    farms: 1,
    houses: 1,
    councilDecisions: 3,
    disasters: zeros([
      'fire',
      'disease',
      'famine',
      'cold',
      'storm',
      'flood',
      'wolf',
      'blight',
      'livestock',
      'accident',
    ] as const),
    collapsed: false,
    recovered: false,
    monthlyPopulation: [],
    monthlyStocks: [],
    chainsFirstYear: {},
    m4: null,
    m5: {
      pass: true,
      years,
      chainsFirstYear: {},
      missingChains: [],
      zeroResources: [],
      unboundedResources: [],
      stats: [],
    },
    chronicleEntries: 3,
    decisionsWithReason: 3,
    records: [],
    ...extra,
  };
}

describe('balance checkpoint (resumable brief-scale run)', () => {
  let dir: string;
  let file: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'balance-ckpt-'));
    file = join(dir, 'run.jsonl');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('reads nothing from a missing file', () => {
    expect(readCheckpoint(file, { years: 50 }).size).toBe(0);
  });

  it('round-trips appended seeds, keyed by seed', () => {
    appendCheckpoint(file, fakeSeed(3, 50));
    appendCheckpoint(file, fakeSeed(7, 50));
    const done = readCheckpoint(file, { years: 50 });
    expect([...done.keys()].sort((a, b) => a - b)).toEqual([3, 7]);
    expect(done.get(7)).toEqual(fakeSeed(7, 50));
  });

  it('ignores a torn last line (a run killed mid-write) and results for another horizon', () => {
    appendCheckpoint(file, fakeSeed(1, 50));
    appendCheckpoint(file, fakeSeed(2, 25)); // a 25-year result must not stand in for a 50-year one
    appendFileSync(file, JSON.stringify(fakeSeed(4, 50)).slice(0, 40), 'utf8');
    const done = readCheckpoint(file, { years: 50 });
    expect([...done.keys()]).toEqual([1]);
  });

  it('ignores a seed stopped early unless the run itself stops when decided', () => {
    writeFileSync(file, JSON.stringify(fakeSeed(5, 50, { yearsRun: 12 })) + '\n', 'utf8');
    expect(readCheckpoint(file, { years: 50 }).size).toBe(0);
    expect(readCheckpoint(file, { years: 50, stopWhenDecided: true }).size).toBe(1);
  });

  it('takes finished seeds from the checkpoint without running them, in seed-list order', async () => {
    const done = new Map([
      [2, fakeSeed(2, 50)],
      [0, fakeSeed(0, 50)],
    ]);
    const ran: number[] = [];
    const report = await runBalanceParallel({
      seeds: [0, 2],
      years: 50,
      jobs: 4,
      done,
      onSeed: (e) => ran.push(e.seed),
    });
    expect(ran).toEqual([]); // nothing simulated: a 50-year seed would take minutes
    expect(report.perSeed.map((e) => e.seed)).toEqual([0, 2]);
    expect(report.perSeed[1].population).toBe(32);
    expect(report.totalCouncilDecisions).toBe(6);
  });

  it('reports only the finished seeds of the list (--report-only), in seed-list order', () => {
    const done = new Map([
      [3, fakeSeed(3, 50, { survived: false, population: 0 })],
      [1, fakeSeed(1, 50)],
      [99, fakeSeed(99, 50)], // not in the seed list
    ]);
    const report = checkpointReport([0, 1, 2, 3], 50, done);
    expect(report.perSeed.map((e) => e.seed)).toEqual([1, 3]);
    expect(report.seeds).toBe(2);
    expect(report.survivalRate).toBe(0.5);
  });
});

describe('M3 is judged within 15 years, whatever the horizon', () => {
  it('counts a town reaching 40 in year 15 and not one reaching it in year 16', () => {
    expect(M3_YEARS).toBe(15);
    expect(reached40Within(1)).toBe(true);
    expect(reached40Within(15)).toBe(true);
    expect(reached40Within(16)).toBe(false);
    expect(reached40Within(null)).toBe(false);
  });

  it('says "within 15 years" in the verdict line', () => {
    const [, m3] = acceptanceLines({
      seeds: 50,
      firstWinterSurvivalRate: 1,
      reached40Rate: 0.62,
      totalCouncilDecisions: 1,
      totalChronicleEntries: 1,
      totalDecisionsWithReason: 1,
    });
    expect(m3).toBe('M3 growth: PASS 62.0% of 50 seeds reached 40+ within 15 years (need >= 60.0%)');
  });
});

describe('appendCheckpoint after a torn write', () => {
  it('keeps the seed appended after a line cut short by a killed run', () => {
    const dir = mkdtempSync(join(tmpdir(), 'balance-ckpt-torn-'));
    const file = join(dir, 'run.jsonl');
    try {
      appendCheckpoint(file, fakeSeed(1, 5));
      // A run killed mid-write leaves a fragment with no trailing newline.
      appendFileSync(file, JSON.stringify(fakeSeed(2, 5)).slice(0, 40), 'utf8');
      appendCheckpoint(file, fakeSeed(3, 5));
      const done = readCheckpoint(file, { years: 5 });
      expect([...done.keys()].sort()).toEqual([1, 3]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
