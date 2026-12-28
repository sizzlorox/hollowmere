import { describe, it, expect, beforeAll } from 'vitest';
import {
  cycleStats,
  judgeM1,
  renderCyclesSvg,
  auditReasons,
  runEcologyBaseline,
  acceptanceLines,
  firstYearLosses,
  m2m3Decided,
  m1Summary,
  type EcologySample,
  type M1Verdict,
} from '../../src/sim/balance-report.js';
import { speciesCaps } from '../../src/sim/animal-population.js';

// Pure report helpers for the M0-M3 acceptance evidence (docs/devlog/21-acceptance-m0-m3.md).
// The ecology baseline is ~1 s per simulated year, so one 3-year run is shared.

const sample = (month: number, trees: number, animals: number[]): EcologySample => ({ month, trees, animals });

describe('cycleStats', () => {
  it('counts peaks and troughs of an oscillating series, ignoring jitter below the threshold', () => {
    // Two clear peaks (100, 120) separated by troughs, plus 1-unit jitter that must not count.
    const series = [20, 21, 20, 60, 100, 99, 100, 40, 10, 11, 10, 70, 120, 50, 15, 40];
    const s = cycleStats(series);
    expect(s.min).toBe(10);
    expect(s.max).toBe(120);
    expect(s.peaks).toBe(2);
    expect(s.troughs).toBe(2);
    expect(s.zeroes).toBe(0);
  });

  it('reports a monotone series as having no peaks and counts zeroes', () => {
    const s = cycleStats([50, 40, 30, 20, 10, 0, 0]);
    expect(s.peaks).toBe(0);
    expect(s.zeroes).toBe(2);
  });
});

describe('judgeM1', () => {
  const caps = speciesCaps();
  // 20 years of monthly samples: every species oscillates on a 4-year period well inside its cap,
  // trees stay level.
  const cycling: EcologySample[] = Array.from({ length: 240 }, (_, m) =>
    sample(
      m,
      10_000 + (m % 7),
      caps.map((cap) => Math.round(cap * (0.4 + 0.25 * Math.sin((2 * Math.PI * m) / 48)))),
    ),
  );

  it('passes cycling animals and a persisting forest', () => {
    const verdict = judgeM1(cycling);
    expect(verdict.reasons.join('\n')).not.toMatch(/FAIL/);
    expect(verdict.pass).toBe(true);
  });

  it('fails when a species goes extinct', () => {
    const dead = cycling.map((s, i) =>
      i > 100 ? { ...s, animals: [s.animals[0], s.animals[1], s.animals[2], 0] } : s,
    );
    const verdict = judgeM1(dead);
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.some((r) => r.includes('wolf') && r.includes('FAIL'))).toBe(true);
  });

  it('fails when a species is flat (no cycle)', () => {
    const flat = cycling.map((s) => ({ ...s, animals: [50, s.animals[1], s.animals[2], s.animals[3]] }));
    const verdict = judgeM1(flat);
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.some((r) => r.includes('rabbit') && r.includes('FAIL'))).toBe(true);
  });

  it('fails a forest that is still collapsing in the final years', () => {
    const collapsing = cycling.map((s) => ({ ...s, trees: Math.round(20_000 * Math.pow(0.97, s.month)) }));
    const verdict = judgeM1(collapsing);
    expect(verdict.pass).toBe(false);
    expect(verdict.hardFail).toBe(true);
    expect(verdict.reasons.some((r) => r.includes('trees') && r.includes('FAIL'))).toBe(true);
  });

  it('marks extinction as a hard failure but a missing second peak as soft', () => {
    expect(judgeM1(cycling).hardFail).toBe(false);
    const dead = cycling.map((s, i) =>
      i > 100 ? { ...s, animals: [s.animals[0], s.animals[1], s.animals[2], 0] } : s,
    );
    expect(judgeM1(dead).hardFail).toBe(true);
    const flat = cycling.map((s) => ({ ...s, animals: [50, s.animals[1], s.animals[2], s.animals[3]] }));
    const verdict = judgeM1(flat);
    expect(verdict.pass).toBe(false);
    expect(verdict.hardFail).toBe(false);
  });

  it('fails a species pinned at its carrying cap as a hard failure', () => {
    const pinned = cycling.map((s) => ({ ...s, animals: [caps[0], s.animals[1], s.animals[2], s.animals[3]] }));
    const verdict = judgeM1(pinned);
    expect(verdict.hardFail).toBe(true);
  });
});

describe('m1Summary (50-seed verdict)', () => {
  const v = (pass: boolean, hardFail = false): M1Verdict => ({ pass, hardFail, reasons: [] });

  it('passes with no hard failures and at most 10% of seeds missing a cycle', () => {
    const verdicts = [...Array(45).fill(v(true)), ...Array(5).fill(v(false))];
    const line = m1Summary(verdicts);
    expect(line).toMatch(/^M1 cycles: PASS/);
    expect(line).toContain('45/50');
  });

  it('fails when more than 10% of seeds miss a cycle', () => {
    const verdicts = [...Array(44).fill(v(true)), ...Array(6).fill(v(false))];
    expect(m1Summary(verdicts)).toMatch(/^M1 cycles: FAIL/);
  });

  it('fails on a single hard failure (extinction, pinned or collapsing forest)', () => {
    const verdicts = [...Array(49).fill(v(true)), v(false, true)];
    const line = m1Summary(verdicts);
    expect(line).toMatch(/^M1 cycles: FAIL/);
    expect(line).toContain('1 hard');
  });

  it('fails an empty run', () => {
    expect(m1Summary([])).toMatch(/^M1 cycles: FAIL/);
  });
});

describe('renderCyclesSvg', () => {
  it('draws one polyline per series inside the view box, with a legend', () => {
    const samples = [sample(0, 100, [1, 2, 3, 4]), sample(1, 200, [4, 3, 2, 1]), sample(2, 150, [2, 2, 2, 2])];
    const svg = renderCyclesSvg(samples, 'seed 42');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.trimEnd().endsWith('</svg>')).toBe(true);
    const lines = [...svg.matchAll(/<polyline[^>]*points="([^"]+)"/g)];
    expect(lines).toHaveLength(5); // trees + 4 species
    const [, , w, h] = /viewBox="([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg)!.slice(1).map(Number);
    for (const [, pts] of lines) {
      const pairs = pts
        .trim()
        .split(/\s+/)
        .map((p) => p.split(',').map(Number));
      expect(pairs).toHaveLength(3);
      for (const [x, y] of pairs) {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(w);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(h);
      }
    }
    for (const name of ['trees', 'rabbit', 'deer', 'boar', 'wolf', 'seed 42']) {
      expect(svg).toContain(name);
    }
  });
});

describe('auditReasons', () => {
  it('counts entries that carry at least one non-empty reason', () => {
    const audit = auditReasons([
      { reasons: ['food shortfall'] },
      { reasons: [] },
      { reasons: ['  '] },
      { reasons: ['x', 'y'] },
    ]);
    expect(audit).toEqual({ entries: 4, withReason: 2 });
  });
});

describe('acceptanceLines', () => {
  it('marks M2 and M3 pass/fail against the brief thresholds', () => {
    const lines = acceptanceLines({
      seeds: 50,
      firstWinterSurvivalRate: 0.7,
      reached40Rate: 0.58,
      totalCouncilDecisions: 10,
      totalChronicleEntries: 10,
      totalDecisionsWithReason: 10,
    });
    expect(lines.find((l) => l.startsWith('M2'))).toMatch(/PASS/);
    expect(lines.find((l) => l.startsWith('M3 growth'))).toMatch(/FAIL/);
    expect(lines.find((l) => l.startsWith('M3 reasons'))).toMatch(/PASS/);
    const missing = acceptanceLines({
      seeds: 50,
      firstWinterSurvivalRate: 0.9,
      reached40Rate: 0.9,
      totalCouncilDecisions: 10,
      totalChronicleEntries: 10,
      totalDecisionsWithReason: 9,
    });
    expect(missing.find((l) => l.startsWith('M3 reasons'))).toMatch(/FAIL/);
  });
});

describe('firstYearLosses', () => {
  it('counts seeds with no deaths in year one and the mean year-one deaths', () => {
    const seed = (deaths: number[]) => ({ records: deaths.map((d) => ({ deaths: d })) });
    const r = firstYearLosses([seed([0, 3]), seed([2, 0]), seed([0]), seed([1, 1])]);
    // Only year one counts: year-two deaths (3) must not change either number.
    expect(r.seedsWithNoDeaths).toBe(2);
    expect(r.meanDeaths).toBeCloseTo(0.75);
    expect(r.line).toMatch(/2\/4 seeds lost nobody in year one/);
  });

  it('treats a seed with no year record as zero deaths and an empty list as zero', () => {
    expect(firstYearLosses([{ records: [] }]).seedsWithNoDeaths).toBe(1);
    expect(firstYearLosses([]).meanDeaths).toBe(0);
  });
});

describe('m2m3Decided (early stop for --stop-when-decided)', () => {
  const Y = 1000; // ticks per year, for readability
  it('is false until year one has ended, even if the town already reached 40', () => {
    expect(m2m3Decided(Y - 1, 1, Y)).toBe(false);
  });
  it('is false after year one while the town has not reached 40', () => {
    expect(m2m3Decided(5 * Y, null, Y)).toBe(false);
  });
  it('is true once year one has ended and the town has reached 40', () => {
    expect(m2m3Decided(Y, 1, Y)).toBe(true);
    expect(m2m3Decided(3 * Y + 7, 3, Y)).toBe(true);
  });
});

describe('runEcologyBaseline (M1: no settlers)', () => {
  let a: ReturnType<typeof runEcologyBaseline>;
  beforeAll(() => {
    a = runEcologyBaseline(7, 3);
  }, 120_000);

  it('samples every month and records every year', () => {
    expect(a.samples).toHaveLength(36);
    expect(a.records).toHaveLength(3);
    expect(a.samples.map((s) => s.month)).toEqual(Array.from({ length: 36 }, (_, i) => i));
    for (const s of a.samples) {
      expect(s.animals).toHaveLength(4);
      expect(s.trees).toBeGreaterThan(0);
    }
  });

  it('is deterministic for a seed and differs across seeds', () => {
    expect(runEcologyBaseline(7, 1).samples).toEqual(a.samples.slice(0, 12));
    expect(runEcologyBaseline(8, 1).samples).not.toEqual(a.samples.slice(0, 12));
  }, 120_000);
});
