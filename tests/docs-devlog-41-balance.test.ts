/**
 * docs/devlog/41-balance-50x50.md records the M2-M6 verdicts at the brief's
 * scale: 50 seeds x 50 years. The run's output is committed as
 * 41-balance-50x50.txt (first line "sim commit: <sha>"). The report must cover
 * all 50 seeds for all 50 years (not a partial checkpoint report), every row
 * must quote the line the report printed and agree with its PASS/FAIL, and
 * every FAIL must be a numbered bug that names its queued fix.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEVLOG = resolve(__dirname, '..', 'docs/devlog');
const DOC = readFileSync(resolve(DEVLOG, '41-balance-50x50.md'), 'utf8');
const REPORT_LINES = readFileSync(resolve(DEVLOG, '41-balance-50x50.txt'), 'utf8')
  .split('\n')
  .map((l) => l.trim());
const STAMP = /^sim commit: ([0-9a-f]{7,40})$/.exec(REPORT_LINES[0] ?? '')?.[1] ?? '';

const rows = (DOC.split(/^## Results\s*$/m)[1]?.split(/^## /m)[0] ?? '')
  .split('\n')
  .filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l) && !/^\|\s*Criterion\s*\|/.test(l))
  .map((l) => {
    const [criterion, verdict, evidence] = l.split('|').slice(1, -1).map((c) => c.trim());
    return { criterion, verdict, evidence };
  });

/** Each M2-M6 criterion and the summary line the balance report prints for it. */
const CRITERIA: [RegExp, string][] = [
  [/^M2: .*first winter/, 'M2 first winter:'],
  [/^M3: .*40\+ people/, 'M3 growth:'],
  [/^M3: .*logged reason/, 'M3 reasons:'],
  [/^M4: .*age pyramid/, 'M4 lifecycle:'],
  [/^M5: .*chain exercised/, 'M5 economy:'],
  [/^M5: .*no resource/, 'M5 economy:'],
  [/^M6: .*each disaster/, 'M6 disasters:'],
  [/^M6: .*collapse/, 'M6 collapse and recovery:'],
];

describe('docs/devlog/41-balance-50x50.md', () => {
  it('rests on a full 50 seeds x 50 years report stamped with its sim commit', () => {
    expect(STAMP, 'first line of 41-balance-50x50.txt is "sim commit: <sha>"').not.toBe('');
    expect(DOC).toContain('41-balance-50x50.txt');
    const header = REPORT_LINES.find((l) => l.startsWith('Hollowmere balance'));
    expect(header).toMatch(/— 50 seed\(s\) x 50 year\(s\)/);
    expect(header).not.toMatch(/report-only|stop-when-decided/);
    expect(REPORT_LINES.find((l) => l.startsWith('M2 first winter:'))).toMatch(/ of 50 seeds /);
    expect(REPORT_LINES.find((l) => l.startsWith('M3 growth:'))).toMatch(/ of 50 seeds /);
    expect(REPORT_LINES.find((l) => l.startsWith('M6 disasters:'))).toMatch(/across 50 seeds x 50 years/);
  });

  it('has one per-seed row for each of the 50 seeds, each run to year 50', () => {
    const head = REPORT_LINES.findIndex((l) => l.startsWith('seed,population,'));
    expect(head).toBeGreaterThan(0);
    const cols = REPORT_LINES[head].split(',');
    const perSeed = REPORT_LINES.slice(head + 1).filter((l) => /^\d+,/.test(l)).map((l) => l.split(','));
    expect(perSeed.map((r) => Number(r[0]))).toEqual(Array.from({ length: 50 }, (_, i) => i));
    const yearsRun = cols.indexOf('yearsRun');
    for (const r of perSeed) expect(Number(r[yearsRun]), `seed ${r[0]} yearsRun`).toBe(50);
  });

  it('has one bold-verdict row per criterion, stamped with the commit', () => {
    for (const [re] of CRITERIA) expect(rows.filter((r) => re.test(r.criterion)), String(re)).toHaveLength(1);
    expect(rows).toHaveLength(CRITERIA.length);
    for (const r of rows) {
      expect(r.verdict, r.criterion).toMatch(/^\*\*(PASS|FAIL)\b.*\*\*/);
      expect(`${r.verdict} ${r.evidence}`, r.criterion).toContain(STAMP);
    }
  });

  it.each(CRITERIA.filter(([re]) => !/chain/.test(String(re))))(
    'quotes the report line for %s and agrees with its verdict',
    (criterion, prefix) => {
      const row = rows.find((r) => criterion.test(r.criterion));
      const printed = REPORT_LINES.find((l) => l.startsWith(prefix));
      expect(printed, `${prefix} in the report`).toBeDefined();
      const own = [...(row?.evidence ?? '').matchAll(/"([^"]+)"/g)].map((q) => q[1]).filter((q) => q.startsWith(prefix));
      expect(own.length, `a quote of "${prefix} …"`).toBeGreaterThan(0);
      for (const q of own) expect(printed).toContain(q.replace(/ …$/, ''));
      const judged = /: (PASS|FAIL)\b/.exec(printed ?? '')?.[1];
      expect(row?.verdict).toMatch(new RegExp(`^\\*\\*${judged}\\b`));
    },
  );

  it('judges the chain row from the printed chain lines: PASS only if every chain ran in every judged seed', () => {
    const row = rows.find((r) => /^M5: .*chain exercised/.test(r.criterion));
    const chains = REPORT_LINES.filter((l) => l.startsWith('chain:'));
    expect(chains.length).toBeGreaterThan(0);
    const all = chains.every((l) => {
      const m = /exercised in (\d+)\/(\d+) seeds/.exec(l);
      return m !== null && m[1] === m[2];
    });
    expect(row?.verdict).toMatch(all ? /^\*\*PASS\b/ : /^\*\*FAIL\b/);
  });

  it('lists every FAIL as a numbered bug that names its queued fix', () => {
    const bugs = (DOC.split(/^## Bugs found\s*$/m)[1]?.split(/^## /m)[0] ?? '').trim().split(/\n(?=\d+\. )/);
    for (const r of rows.filter((x) => /^\*\*FAIL/.test(x.verdict))) {
      const milestone = r.criterion.split(':')[0];
      const bug = bugs.find((b) => /^\d+\. \*\*/.test(b) && b.includes(`**${milestone}:`));
      expect(bug, `a bug for ${r.criterion}`).toBeDefined();
      expect(bug, `${milestone} bug names its queue entry`).toMatch(/Queued: \S+/);
    }
  });
});
