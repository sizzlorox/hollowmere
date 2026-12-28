/**
 * docs/devlog/40-m4-m6-verdicts.md records the M2-M6 verdicts of one balance
 * run on a named commit. The run's output is committed as 24-final-balance.txt
 * (first line "sim commit: <sha>"). Every M2-M6 row must name that commit,
 * quote the line the report printed and agree with its PASS/FAIL, and every
 * FAIL must be a numbered bug that names its queued fix.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEVLOG = resolve(__dirname, '..', 'docs/devlog');
const DOC = readFileSync(resolve(DEVLOG, '40-m4-m6-verdicts.md'), 'utf8');
const REPORT_LINES = readFileSync(resolve(DEVLOG, '24-final-balance.txt'), 'utf8')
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
  [/^M5: .*no resource/, 'M5 economy:'],
  [/^M6: .*each disaster/, 'M6 disasters:'],
  [/^M6: .*collapse/, 'M6 collapse and recovery:'],
];

describe('docs/devlog/40-m4-m6-verdicts.md', () => {
  it('rests on a report stamped with its sim commit', () => {
    expect(STAMP, 'first line of 24-final-balance.txt is "sim commit: <sha>"').not.toBe('');
    expect(DOC).toContain('24-final-balance.txt');
  });

  it('has one bold-verdict row per M2-M6 criterion, plus the M5 chain row', () => {
    for (const [re] of CRITERIA)
      expect(
        rows.filter((r) => re.test(r.criterion)),
        String(re),
      ).toHaveLength(1);
    expect(rows.filter((r) => /^M5: .*chain exercised/.test(r.criterion))).toHaveLength(1);
    expect(rows).toHaveLength(CRITERIA.length + 1);
    for (const r of rows) expect(r.verdict, r.criterion).toMatch(/^\*\*.+\*\*/);
  });

  it('stamps every row with the commit the report was run on', () => {
    for (const r of rows) expect(`${r.verdict} ${r.evidence}`, r.criterion).toContain(STAMP);
  });

  it.each(CRITERIA)('quotes the report line for %s and agrees with its verdict', (criterion, prefix) => {
    const row = rows.find((r) => criterion.test(r.criterion));
    const printed = REPORT_LINES.find((l) => l.startsWith(prefix));
    expect(printed, `${prefix} in the report`).toBeDefined();
    const own = [...(row?.evidence ?? '').matchAll(/"([^"]+)"/g)].map((q) => q[1]).filter((q) => q.startsWith(prefix));
    expect(own.length, `a quote of "${prefix} …"`).toBeGreaterThan(0);
    for (const q of own) expect(printed).toContain(q.replace(/ …$/, ''));
    const judged = /: (PASS|FAIL)\b/.exec(printed ?? '')?.[1];
    expect(row?.verdict).toMatch(new RegExp(`^\\*\\*${judged}\\b`));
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
