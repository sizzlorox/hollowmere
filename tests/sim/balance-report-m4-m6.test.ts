import { describe, it, expect } from 'vitest';
import {
  aliveAtYear,
  collapseAndRecovery,
  judgeM4,
  judgeM5,
  lifeTableE0,
  m4Snapshot,
  m4Summary,
  m5Summary,
  m6Lines,
  requiredChains,
  resourceStats,
  trackedResources,
} from '../../src/sim/balance-report.js';
import type { VillagerRecord } from '../../src/sim/genealogy.js';
import simData from '../../data/tuning.js';

// Pure judgements for the M4-M6 acceptance evidence (docs/devlog/22-acceptance-m4-m6.md).
// Every test feeds hand-built data where the right verdict is known, including a
// failing case, so a judgement that always says PASS cannot get through.

const DAYS_PER_YEAR = 360;
let nextId = 0;
const person = (ageYears: number, opts: Partial<VillagerRecord> = {}): VillagerRecord => ({
  id: nextId++,
  name: 'x',
  sex: 'female',
  ageDays: Math.round(ageYears * DAYS_PER_YEAR),
  mother: null,
  father: null,
  spouse: null,
  children: [],
  dead: false,
  causeOfDeath: null,
  ageAtDeath: null,
  bornTick: 0,
  ...opts,
});

/** Grandmother (alive, 70) -> mother (alive, 45) -> daughter (alive, 20) -> babies, plus a young cohort and some deaths. */
function threeGenerationTown(): VillagerRecord[] {
  nextId = 0;
  const gran = person(70);
  const mum = person(45, { mother: gran.id });
  const girl = person(20, { mother: mum.id });
  const kids = [0, 2, 3, 6, 8, 11, 13].map((a) => person(a, { mother: girl.id }));
  const adults = [25, 28, 33, 38, 41].map((a) => person(a));
  const dead = [
    person(0, { dead: true, ageAtDeath: 0.5, causeOfDeath: 'infant' }),
    person(0, { dead: true, ageAtDeath: 1, causeOfDeath: 'infant' }),
    person(0, { dead: true, ageAtDeath: 55, causeOfDeath: 'disease' }),
    person(0, { dead: true, ageAtDeath: 72, causeOfDeath: 'oldAge' }),
  ];
  return [gran, mum, girl, ...kids, ...adults, ...dead];
}

describe('m4Snapshot and judgeM4 (age pyramid, life expectancy, generations)', () => {
  it('measures a living three-generation family, the pyramid and life expectancy from the records', () => {
    const snap = m4Snapshot(threeGenerationTown(), 40);
    expect(snap.year).toBe(40);
    expect(snap.population).toBe(15);
    expect(snap.pyramid.reduce((a, b) => a + b, 0)).toBe(15);
    // Ages 0, 2 and 3 belong in the 0-4 bucket (genealogyAnalysis.agePyramid used to put them in 5-9).
    expect(snap.pyramid[0]).toBe(3);
    expect(snap.pyramid[1]).toBe(2); // 6, 8
    expect(snap.pyramid[16]).toBe(0); // nobody is 80+
    expect(snap.generationDepth).toBe(3); // living babies -> girl -> mum -> gran
    expect(snap.deaths).toBe(4);
    expect(snap.meanAgeAtDeath).toBeCloseTo((0.5 + 1 + 55 + 72) / 4);
    expect(snap.adultLifeExpectancy).toBeCloseTo((55 + 72) / 2);
    expect(snap.lifeExpectancy).toBeCloseTo(lifeTableE0(threeGenerationTown(), 40)!);
    expect(snap.under15).toBe(7);
    expect(snap.over60).toBe(1);
    expect(snap.oldest).toBe(70);
    const verdict = judgeM4(snap);
    expect(verdict.reasons.join('\n')).not.toMatch(/FAIL/);
    expect(verdict.pass).toBe(true);
  });

  it('fails a town with only two living generations', () => {
    nextId = 0;
    const mum = person(30);
    const kids = [1, 3, 5, 7].map((a) => person(a, { mother: mum.id }));
    const dead = [person(0, { dead: true, ageAtDeath: 40, causeOfDeath: 'disease' })];
    const verdict = judgeM4(m4Snapshot([mum, ...kids, ...dead], 40));
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.join('\n')).toMatch(/FAIL generations/);
  });

  it('fails an inverted pyramid: more elders than children, no births in five years', () => {
    nextId = 0;
    const gran = person(75);
    const mum = person(62, { mother: gran.id });
    const old = [61, 64, 66, 70, 71].map((a) => person(a));
    const kid = person(14, { mother: mum.id });
    const dead = [person(0, { dead: true, ageAtDeath: 40, causeOfDeath: 'disease' })];
    const verdict = judgeM4(m4Snapshot([gran, mum, ...old, kid, ...dead], 40));
    expect(verdict.pass).toBe(false);
    expect(verdict.reasons.join('\n')).toMatch(/FAIL age pyramid/);
  });

  it('fails an implausible life expectancy, and a town where nobody ever died', () => {
    const town = threeGenerationTown().map((r) => (r.dead ? { ...r, ageAtDeath: 95 } : r));
    expect(judgeM4(m4Snapshot(town, 40)).reasons.join('\n')).toMatch(/FAIL life expectancy/);
    const immortal = threeGenerationTown().filter((r) => !r.dead);
    expect(judgeM4(m4Snapshot(immortal, 40)).pass).toBe(false);
  });

  it('summarises seeds: a surviving seed that did not reach the year counts against the verdict', () => {
    const good = m4Snapshot(threeGenerationTown(), 40);
    const alive = (seed: number, snapshot: typeof good | null) => ({ seed, snapshot, alive: true });
    const pass = m4Summary([alive(1, good), alive(2, good), alive(3, good)], 40);
    expect(pass).toMatch(/^M4 lifecycle: PASS 3\/3/);
    expect(pass).toMatch(/left out 0 seed\(s\)/);
    // A run stopped early (stopWhenDecided) is alive but has no snapshot: still a failure.
    const fail = m4Summary([alive(1, good), alive(2, null), alive(3, good)], 40);
    expect(fail).toMatch(/^M4 lifecycle: FAIL 2\/3/);
    expect(fail).toMatch(/1 seed\(s\) alive but did not reach year 40/);
  });

  it('leaves a collapsed seed out of M4: it counts for M6 only', () => {
    const good = m4Snapshot(threeGenerationTown(), 40);
    const line = m4Summary(
      [
        { seed: 1, snapshot: good, alive: true },
        { seed: 5, snapshot: null, alive: false },
        { seed: 7, snapshot: good, alive: true },
      ],
      40,
    );
    expect(line).toMatch(/^M4 lifecycle: PASS 2\/2 surviving seeds plausible at year 40/);
    expect(line).toMatch(/left out 1 seed\(s\) whose town collapsed before year 40 \(counted for M6 only\): \[5\]/);
  });

  it('still fails a surviving implausible seed when a collapsed one is left out', () => {
    const good = m4Snapshot(threeGenerationTown(), 40);
    const immortal = m4Snapshot(
      threeGenerationTown().filter((r) => !r.dead),
      40,
    );
    expect(judgeM4(immortal).pass).toBe(false);
    const line = m4Summary(
      [
        { seed: 1, snapshot: good, alive: true },
        { seed: 2, snapshot: immortal, alive: true },
        { seed: 5, snapshot: null, alive: false },
      ],
      40,
    );
    expect(line).toMatch(/^M4 lifecycle: FAIL 1\/2 surviving seeds/);
  });

  it('fails M4 when every town collapsed: nothing is left to judge', () => {
    const line = m4Summary([{ seed: 5, snapshot: null, alive: false }], 40);
    expect(line).toMatch(/^M4 lifecycle: FAIL 0\/0/);
  });
});

describe('lifeTableE0 (life expectancy at birth from age-specific death rates)', () => {
  const MAX_AGE = simData.lifecycle.maxAgeYears;
  const born = (opts: Partial<VillagerRecord>): VillagerRecord => person(0, { bornTick: 100, ...opts });

  it('gives a cohort that all dies at age 1 a life expectancy of about 1 year', () => {
    const cohort = Array.from({ length: 10 }, () => born({ ageDays: DAYS_PER_YEAR, dead: true, ageAtDeath: 1 }));
    expect(lifeTableE0(cohort, 40)).toBeCloseTo(1, 1);
  });

  it('gives a town where nobody dies the full lifespan', () => {
    const everyAge = Array.from({ length: MAX_AGE }, (_, a) => person(a + 0.5, { bornTick: a < 40 ? 100 : 0 }));
    expect(lifeTableE0(everyAge, 40)).toBeCloseTo(MAX_AGE, 5);
  });

  it('is not the mean age at death: a young town whose only deaths are infants still has a long life expectancy', () => {
    // 20 of 100 town-born babies died at six months; 80 grew up; 60 founders aged 20-79 never died.
    const babies = [
      ...Array.from({ length: 20 }, () => born({ ageDays: DAYS_PER_YEAR / 2, dead: true, ageAtDeath: 0.5 })),
      ...Array.from({ length: 80 }, (_, i) => born({ ageDays: Math.round((i % 40) * DAYS_PER_YEAR) })),
    ];
    const founders = Array.from({ length: 60 }, (_, i) => person(20 + i));
    const snap = m4Snapshot([...babies, ...founders], 40);
    expect(snap.meanAgeAtDeath).toBeCloseTo(0.5);
    expect(snap.lifeExpectancy!).toBeGreaterThan(40);
    expect(judgeM4(snap).reasons.join('\n')).toMatch(/FAIL life expectancy/); // too long once measured right
  });

  it('counts a founder at risk only from the age they arrived, not from birth', () => {
    // A founder aged 60 at year 40 arrived at 20; ages 0-19 were never observed in town.
    const founders = Array.from({ length: 10 }, () => person(60));
    const infants = Array.from({ length: 10 }, () => born({ ageDays: DAYS_PER_YEAR, dead: true, ageAtDeath: 1 }));
    // Were the founders counted from birth, their 200 person-years in 0-19 would dilute the infant death rate.
    expect(lifeTableE0([...founders, ...infants], 40)).toBeCloseTo(lifeTableE0(infants, 40)!, 5);
  });

  it('counts a migrant at risk only from the age they arrived (bornTick is their arrival)', () => {
    // A migrant aged 35 at year 40 arrived in year 35 at age 30 (Settlement.admitSettlers).
    const TICKS_PER_YEAR = simData.calendar.ticksPerDay * DAYS_PER_YEAR;
    const migrants = Array.from({ length: 10 }, () => person(35, { bornTick: 35 * TICKS_PER_YEAR }));
    const infants = Array.from({ length: 10 }, () => born({ ageDays: DAYS_PER_YEAR, dead: true, ageAtDeath: 1 }));
    // Counted from birth, their 300 person-years in 0-29 would dilute the infant death rate.
    expect(lifeTableE0([...migrants, ...infants], 40)).toBeCloseTo(lifeTableE0(infants, 40)!, 5);
  });

  it('has no estimate without anyone observed', () => {
    expect(lifeTableE0([], 40)).toBeNull();
  });
});

describe('requiredChains and trackedResources (M5 scope from data/sim.json)', () => {
  it("names one chain per recipe in data/sim.json, in the economy's own audit format", () => {
    const chains = requiredChains();
    expect(chains).toHaveLength(simData.economy.recipes.length);
    expect(chains).toContain('chain: ironOre+charcoal→iron');
    expect(chains).toContain('chain: flour+firewood→bread');
    expect(chains).toContain('chain: clay→pottery');
  });

  it('tracks every recipe input and output plus food', () => {
    const tracked = trackedResources();
    for (const r of simData.economy.recipes) {
      expect(tracked).toContain(r.outputId);
      for (const input of Object.keys(r.inputs)) expect(tracked).toContain(input);
    }
    expect(tracked).toContain('food');
  });
});

describe('resourceStats (min, max, time at zero, permanently zero, unbounded)', () => {
  const months = 360;

  it('reports min, max and months at zero', () => {
    const series = Array.from({ length: months }, (_, m) => (m % 10 === 0 ? 0 : 50 + (m % 7)));
    const s = resourceStats('firewood', series);
    expect(s.min).toBe(0);
    expect(s.max).toBe(56);
    expect(s.monthsAtZero).toBe(36);
    expect(s.permanentlyZero).toBe(false);
    expect(s.unbounded).toBe(false);
  });

  it('flags a resource that sits at zero for the whole final third', () => {
    const series = Array.from({ length: months }, (_, m) => (m < 200 ? 30 : 0));
    expect(resourceStats('iron', series).permanentlyZero).toBe(true);
  });

  it('flags a stock still climbing faster and faster at the end', () => {
    const series = Array.from({ length: months }, (_, m) => m * m);
    expect(resourceStats('pottery', series).unbounded).toBe(true);
  });

  it('does not flag a stock held flat at a cap while the town shrinks (per-head rises, stock does not)', () => {
    // Seed 15 (doc 41): the town falls 72 -> 7 while flour sits at its store cap.
    const series = Array.from({ length: months }, (_, m) => (m < 24 ? m * 10 : 240));
    const s = resourceStats('flour', series);
    expect(s.unbounded).toBe(false);
    expect(s.permanentlyZero).toBe(false);
  });

  it('does not flag a stock with a seasonal swing around a flat level', () => {
    const series = Array.from({ length: months }, (_, m) => 1000 + 600 * Math.sin((2 * Math.PI * m) / 12));
    expect(resourceStats('food', series).unbounded).toBe(false);
  });

  it('does not flag a stock that refills after a famine and levels off at its cap', () => {
    // Full until a famine in the middle third, empty for two years, then refilling to a cap by year 21.
    const series = Array.from({ length: months }, (_, m) =>
      m < 150 ? 2000 : m < 174 ? 50 : Math.min(4000, 50 + (m - 174) * 60),
    );
    expect(resourceStats('food', series).unbounded).toBe(false);
  });

  it('flags a stock that grows without limit, steadily (the town size does not excuse it)', () => {
    const series = Array.from({ length: months }, (_, m) => 10 + m * 3);
    expect(resourceStats('grain', series).unbounded).toBe(true);
  });

  // Judge decision 2 (coordinator): unbounded needs BOTH the absolute and the per-head stock still
  // climbing; a plateau in either one is bounded.
  const growingTown = Array.from({ length: months }, (_, m) => 30 + m / 4); // 30 -> 120 people

  it('does not flag a stock held at a fixed per-head target in a town that is still growing', () => {
    // Seed 23 (doc 41 rerun): firewood at exactly 19.5 kg/head while the town grows 78 -> 109.
    const series = growingTown.map((p) => p * 19.5);
    expect(resourceStats('firewood', series).unbounded).toBe(true); // absolute alone: climbing
    expect(resourceStats('firewood', series, growingTown).unbounded).toBe(false);
  });

  it('flags a stock rising faster than the town grows (per-head climbs too)', () => {
    const series = growingTown.map((p, m) => p * (1 + m / 20));
    expect(resourceStats('cheese', series, growingTown).unbounded).toBe(true);
  });

  it('does not flag a per-head stock rising only because the town shrinks under a flat stock', () => {
    const shrinking = Array.from({ length: months }, (_, m) => 120 - m / 4);
    const series = Array.from({ length: months }, () => 2400);
    expect(resourceStats('flour', series, shrinking).unbounded).toBe(false);
  });

  it('judgeM5 reads the population series for the per-head check', () => {
    const allChains = Object.fromEntries(requiredChains().map((c) => [c, 1]));
    const stocks = growingTown.map((p) =>
      Object.fromEntries(trackedResources().map((r) => [r, r === 'grain' ? p * 40 : 20 + (p % 7)])),
    );
    expect(judgeM5({ chainsFirstYear: allChains, stocks, years: 30 }).unboundedResources).toEqual(['grain']);
    const v = judgeM5({ chainsFirstYear: allChains, stocks, population: growingTown, years: 30 });
    expect(v.unboundedResources).toEqual([]);
    expect(v.pass).toBe(true);
  });

  it('flags a stock stuck at zero (and does not call it unbounded)', () => {
    const series = Array.from({ length: months }, (_, m) => (m < 60 ? 5 : 0));
    const s = resourceStats('cheese', series);
    expect(s.permanentlyZero).toBe(true);
    expect(s.unbounded).toBe(false);
  });
});

describe('judgeM5 and m5Summary', () => {
  const months = 360;
  const healthy = (): Array<Record<string, number>> =>
    Array.from({ length: months }, (_, m) =>
      Object.fromEntries(trackedResources().map((r) => [r, 20 + ((m * 7) % 13)])),
    );
  const allChains = (): Record<string, number> => Object.fromEntries(requiredChains().map((c, i) => [c, 1 + (i % 5)]));

  it('passes when every chain ran by year 30 and every resource stays bounded and off zero', () => {
    const v = judgeM5({ chainsFirstYear: allChains(), stocks: healthy(), years: 30 });
    expect(v.missingChains).toEqual([]);
    expect(v.zeroResources).toEqual([]);
    expect(v.unboundedResources).toEqual([]);
    expect(v.pass).toBe(true);
  });

  it('fails a chain that never ran, or first ran after year 30', () => {
    const chains = allChains();
    delete chains['chain: clay→pottery'];
    chains['chain: milk→cheese'] = 31;
    const v = judgeM5({ chainsFirstYear: chains, stocks: healthy(), years: 30 });
    expect(v.pass).toBe(false);
    expect(v.missingChains.sort()).toEqual(['chain: clay→pottery', 'chain: milk→cheese']);
  });

  it('fails a resource that is never stocked at all', () => {
    const stocks = healthy().map((s) => ({ ...s, leather: 0 }));
    const v = judgeM5({ chainsFirstYear: allChains(), stocks, years: 30 });
    expect(v.pass).toBe(false);
    expect(v.zeroResources).toEqual(['leather']);
  });

  it('summarises seeds with per-resource min/max/time-at-zero lines', () => {
    const good = judgeM5({ chainsFirstYear: allChains(), stocks: healthy(), years: 30 });
    const bad = judgeM5({
      chainsFirstYear: {},
      stocks: healthy().map((s) => ({ ...s, leather: 0 })),
      years: 30,
    });
    const alive = (seed: number, verdict: typeof good) => ({ seed, verdict, alive: true });
    const lines = m5Summary([alive(1, good), alive(2, bad)], 30);
    expect(lines[0]).toMatch(/^M5 economy: FAIL 1\/2 surviving seeds/);
    expect(lines.some((l) => /^ {2}leather: min 0 max \d+/.test(l))).toBe(true);
    expect(lines.some((l) => /chain: clay→pottery: exercised in 1\/2 seeds/.test(l))).toBe(true);
    expect(m5Summary([alive(1, good), alive(2, good)], 30)[0]).toMatch(/^M5 economy: PASS 2\/2 surviving seeds/);
  });

  // A town that dies in the last third fails M5 on its own (here a log pile still climbing with
  // nobody left to burn it), but a collapsed seed is judged for M6 only (doc 29 bug 3).
  const collapsedLate = (): ReturnType<typeof judgeM5> =>
    judgeM5({
      chainsFirstYear: allChains(),
      stocks: healthy().map((s, m) => (m >= 300 ? { ...s, log: 500 + (m - 300) * 40 } : s)),
      years: 30,
    });

  it('leaves a collapsed seed out of M5, chain and resource lines included: it counts for M6 only', () => {
    const good = judgeM5({ chainsFirstYear: allChains(), stocks: healthy(), years: 30 });
    const dead = collapsedLate();
    expect(dead.pass).toBe(false);
    const lines = m5Summary(
      [
        { seed: 1, verdict: good, alive: true },
        { seed: 5, verdict: dead, alive: false },
      ],
      30,
    );
    expect(lines[0]).toMatch(/^M5 economy: PASS 1\/1 surviving seeds/);
    expect(lines[0]).toMatch(/left out 1 seed\(s\) whose town collapsed before year 30 \(counted for M6 only\): \[5\]/);
    expect(lines.some((l) => /^ {2}log: .*unbounded in 0\/1$/.test(l))).toBe(true);
  });

  it('still fails a surviving seed with a stuck resource when a collapsed one is left out', () => {
    const good = judgeM5({ chainsFirstYear: allChains(), stocks: healthy(), years: 30 });
    const stuck = judgeM5({
      chainsFirstYear: allChains(),
      stocks: healthy().map((s) => ({ ...s, leather: 0 })),
      years: 30,
    });
    const lines = m5Summary(
      [
        { seed: 1, verdict: good, alive: true },
        { seed: 2, verdict: stuck, alive: true },
        { seed: 5, verdict: collapsedLate(), alive: false },
      ],
      30,
    );
    expect(lines[0]).toMatch(/^M5 economy: FAIL 1\/2 surviving seeds/);
    expect(lines.some((l) => /^ {2}leather: .*stuck at zero in 1\/2/.test(l))).toBe(true);
  });

  it('fails M5 when every town collapsed: nothing is left to judge', () => {
    expect(m5Summary([{ seed: 5, verdict: collapsedLate(), alive: false }], 30)[0]).toMatch(/^M5 economy: FAIL 0\/0/);
  });
});

describe('aliveAtYear (which seeds M4 and M5 judge)', () => {
  const seed = (monthlyPopulation: number[], population: number) => ({ monthlyPopulation, population });

  it('reads the population at the end of the year from the month after it', () => {
    const pop = [...Array(24).fill(10), ...Array(12).fill(0)]; // 3-year run, dead from month 24
    expect(aliveAtYear(seed(pop, 0), 1)).toBe(true);
    expect(aliveAtYear(seed(pop, 0), 2)).toBe(false);
    expect(aliveAtYear(seed(pop, 0), 3)).toBe(false);
  });

  it("uses the final population for the run's last year", () => {
    expect(aliveAtYear(seed(Array(12).fill(10), 4), 1)).toBe(true);
    // Died during the last year: alive at every month start, 0 at the end.
    expect(aliveAtYear(seed(Array(12).fill(10), 0), 1)).toBe(false);
  });
});

describe('collapseAndRecovery (M6 per-seed outcome)', () => {
  it('does not call plain growth a recovery', () => {
    // 8 settlers grow to 60: the old rule (min <= peak/2) called this "recovered".
    const growth = Array.from({ length: 120 }, (_, m) => 8 + Math.floor(m / 2));
    expect(collapseAndRecovery(growth)).toEqual({ collapsed: false, recovered: false });
  });

  it('calls a crash to under half the peak followed by regrowth a recovery', () => {
    const series = [8, 20, 40, 60, 60, 50, 28, 25, 30, 40, 48, 52];
    expect(collapseAndRecovery(series)).toEqual({ collapsed: false, recovered: true });
  });

  it('a crash without regrowth is neither a collapse nor a recovery', () => {
    expect(collapseAndRecovery([8, 30, 60, 40, 25, 22, 20])).toEqual({ collapsed: false, recovered: false });
  });

  it('a town that dies out has collapsed and has not recovered', () => {
    expect(collapseAndRecovery([8, 30, 60, 20, 5, 0, 0])).toEqual({ collapsed: true, recovered: false });
  });
});

describe('m6Lines', () => {
  const census = {
    fire: 3,
    disease: 9,
    famine: 1,
    cold: 2,
    storm: 40,
    flood: 4,
    wolf: 2,
    blight: 7,
    livestock: 3,
    accident: 5,
  };

  it('passes when every disaster type occurred and towns both collapsed and recovered', () => {
    const lines = m6Lines({
      seeds: 50,
      years: 50,
      disasterCensus: census,
      collapsedSeeds: [3],
      recoveredSeeds: [4, 9],
    });
    expect(lines[0]).toMatch(/^M6 disasters: PASS 10\/10 types occurred/);
    expect(lines[1]).toMatch(/^M6 collapse and recovery: PASS 1 collapsed, 2 recovered/);
  });

  it('fails a disaster type that never occurred, and a run with no collapse', () => {
    const lines = m6Lines({
      seeds: 50,
      years: 50,
      disasterCensus: { ...census, flood: 0 },
      collapsedSeeds: [],
      recoveredSeeds: [4],
    });
    expect(lines[0]).toMatch(/^M6 disasters: FAIL 9\/10 types occurred.*missing: flood/);
    expect(lines[1]).toMatch(/^M6 collapse and recovery: FAIL 0 collapsed/);
  });

  it("says so when the run is smaller than the brief's 50 seeds x 50 years", () => {
    const lines = m6Lines({ seeds: 8, years: 40, disasterCensus: census, collapsedSeeds: [1], recoveredSeeds: [2] });
    expect(lines[0]).toMatch(/8 seeds x 40 years, below the brief's 50 x 50/);
  });
});
