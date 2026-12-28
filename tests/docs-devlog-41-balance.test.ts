/**
 * docs/devlog/41-balance-50x50.md records the M2-M6 verdicts at the brief's
 * scale: 50 seeds x 50 years. The run's output is committed as
 * 41-balance-50x50.txt (first line "sim commit: <sha>"). The report must cover
 * all 50 seeds for all 50 years (not a partial checkpoint report), every row
 * must quote the line the report printed and agree with its PASS/FAIL, and
 * every FAIL must be a numbered bug that names its queued fix. Doc 41 is a
 * dated record now: docs/devlog/43-acceptance-head.md (checked below) holds
 * the verdicts re-run on a newer sim.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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
    const [criterion, verdict, evidence] = l
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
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
    const perSeed = REPORT_LINES.slice(head + 1)
      .filter((l) => /^\d+,/.test(l))
      .map((l) => l.split(','));
    expect(perSeed.map((r) => Number(r[0]))).toEqual(Array.from({ length: 50 }, (_, i) => i));
    const yearsRun = cols.indexOf('yearsRun');
    for (const r of perSeed) expect(Number(r[yearsRun]), `seed ${r[0]} yearsRun`).toBe(50);
  });

  it('has one bold-verdict row per criterion, stamped with the commit', () => {
    for (const [re] of CRITERIA)
      expect(
        rows.filter((r) => re.test(r.criterion)),
        String(re),
      ).toHaveLength(1);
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
      const own = [...(row?.evidence ?? '').matchAll(/"([^"]+)"/g)]
        .map((q) => q[1])
        .filter((q) => q.startsWith(prefix));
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

  it('says at the top that docs/devlog/43-acceptance-head.md replaces its verdicts', () => {
    const top = DOC.split(/^## /m)[0];
    expect(top).toMatch(/\*\*Superseded\*\*/);
    expect(top).toContain('(43-acceptance-head.md)');
  });
});

/**
 * docs/devlog/43-acceptance-head.md replaces doc 41: the same 50 seeds x 50
 * years balance re-run on a newer HEAD, with one verdict table covering every
 * milestone M0-M8. Its raw output is 43-balance-50x50-head.txt. Every quoted
 * number must be in that file, every M2-M6 verdict must agree with what the
 * report printed, and every FAIL or NOT RUN must be a named gap.
 */
const readOr = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const HEAD_DOC = readOr(resolve(DEVLOG, '43-acceptance-head.md'));
const HEAD_LINES = readOr(resolve(DEVLOG, '43-balance-50x50-head.txt'))
  .split('\n')
  .map((l) => l.trim());
const HEAD_STAMP = /^sim commit: ([0-9a-f]{7,40})$/.exec(HEAD_LINES[0] ?? '')?.[1] ?? '';

const headRows = (HEAD_DOC.split(/^## Results\s*$/m)[1]?.split(/^## /m)[0] ?? '')
  .split('\n')
  .filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l) && !/^\|\s*Criterion\s*\|/.test(l))
  .map((l) => {
    const [criterion, verdict, evidence] = l
      .split('|')
      .slice(1, -1)
      .map((c) => c.trim());
    return { criterion, verdict, evidence };
  });
const quotes = (s: string): string[] => [...s.matchAll(/"([^"]+)"/g)].map((q) => q[1].replace(/ …$/, ''));

describe('docs/devlog/43-acceptance-head.md', () => {
  it('rests on a full 50 seeds x 50 years report stamped with a commit on this branch', () => {
    expect(HEAD_STAMP, 'first line of 43-balance-50x50-head.txt is "sim commit: <sha>"').not.toBe('');
    expect(HEAD_DOC.split('\n')[0], 'the title names the sim commit').toContain(HEAD_STAMP);
    expect(HEAD_DOC).toContain('(43-balance-50x50-head.txt)');
    const header = HEAD_LINES.find((l) => l.startsWith('Hollowmere balance'));
    expect(header).toMatch(/— 50 seed\(s\) x 50 year\(s\)/);
    expect(header).not.toMatch(/report-only|stop-when-decided/);
    let ancestor = true;
    try {
      execFileSync('git', ['merge-base', '--is-ancestor', HEAD_STAMP, 'HEAD'], { stdio: 'ignore' });
    } catch (e) {
      // status 1 means "not an ancestor"; anything else (no git, shallow clone) is not this test's business
      ancestor = (e as { status?: number }).status !== 1;
    }
    expect(ancestor, `${HEAD_STAMP} is an ancestor of HEAD`).toBe(true);
  });

  it('has one per-seed row for each of the 50 seeds, each run to year 50', () => {
    const head = HEAD_LINES.findIndex((l) => l.startsWith('seed,population,'));
    expect(head).toBeGreaterThan(0);
    const cols = HEAD_LINES[head].split(',');
    const perSeed = HEAD_LINES.slice(head + 1)
      .filter((l) => /^\d+,/.test(l))
      .map((l) => l.split(','));
    expect(perSeed.map((r) => Number(r[0]))).toEqual(Array.from({ length: 50 }, (_, i) => i));
    const yearsRun = cols.indexOf('yearsRun');
    for (const r of perSeed) expect(Number(r[yearsRun]), `seed ${r[0]} yearsRun`).toBe(50);
  });

  it('has a bold verdict row for every milestone M0 to M8 and each M2-M6 criterion once', () => {
    for (let m = 0; m <= 8; m++) {
      expect(
        headRows.some((r) => r.criterion.startsWith(`M${m}: `)),
        `a row for M${m}`,
      ).toBe(true);
    }
    for (const [re] of CRITERIA)
      expect(
        headRows.filter((r) => re.test(r.criterion)),
        String(re),
      ).toHaveLength(1);
    for (const r of headRows) expect(r.verdict, r.criterion).toMatch(/^\*\*(PASS|FAIL|NOT RUN)\b.*\*\*/);
  });

  it.each(CRITERIA)('quotes the report line for %s and agrees with its verdict', (criterion, prefix) => {
    const row = headRows.find((r) => criterion.test(r.criterion));
    const printed = HEAD_LINES.find((l) => l.startsWith(prefix));
    expect(printed, `${prefix} in the report`).toBeDefined();
    if (/chain/.test(String(criterion))) {
      const chains = HEAD_LINES.filter((l) => l.startsWith('chain:'));
      expect(chains.length).toBeGreaterThan(0);
      const all = chains.every((l) => {
        const m = /exercised in (\d+)\/(\d+) seeds/.exec(l);
        return m !== null && m[1] === m[2];
      });
      expect(row?.verdict).toMatch(all ? /^\*\*PASS\b/ : /^\*\*FAIL\b/);
      return;
    }
    expect(
      quotes(row?.evidence ?? '').some((q) => q.startsWith(prefix)),
      `a quote of "${prefix} …"`,
    ).toBe(true);
    const judged = /: (PASS|FAIL)\b/.exec(printed ?? '')?.[1];
    expect(row?.verdict).toMatch(new RegExp(`^\\*\\*${judged}\\b`));
  });

  it('takes every quoted M2-M6 number from the report, word for word', () => {
    const balanceRows = headRows.filter((r) => /^M[2-6]: /.test(r.criterion));
    expect(balanceRows.length).toBe(CRITERIA.length);
    for (const r of balanceRows) {
      for (const q of quotes(r.evidence)) {
        expect(
          HEAD_LINES.some((l) => l.includes(q)),
          `"${q}" (${r.criterion}) is in the report`,
        ).toBe(true);
      }
    }
  });

  it('cites an existing file for every M0, M1, M7 and M8 row', () => {
    for (const r of headRows.filter((x) => /^M[0178]: /.test(x.criterion))) {
      const links = [...r.evidence.matchAll(/\]\(([^)#]+)\)/g)].map((m) => m[1]);
      expect(links.length, `${r.criterion} links its evidence`).toBeGreaterThan(0);
      for (const l of links) expect(existsSync(resolve(DEVLOG, l)), `${l} (${r.criterion}) exists`).toBe(true);
    }
  });

  it('lists every FAIL and NOT RUN as a numbered, named gap', () => {
    const gaps = (HEAD_DOC.split(/^## Gaps\s*$/m)[1]?.split(/^## /m)[0] ?? '').trim().split(/\n(?=\d+\. )/);
    const open = headRows.filter((x) => /^\*\*(FAIL|NOT RUN)/.test(x.verdict));
    for (const r of open) {
      const milestone = r.criterion.split(':')[0];
      const gap = gaps.find((g) => /^\d+\. \*\*/.test(g) && g.includes(`**${milestone}:`));
      expect(gap, `a gap for ${r.criterion}`).toBeDefined();
      expect(r.evidence, `${r.criterion} points at its gap`).toMatch(/Gap \d+/);
    }
  });
});
