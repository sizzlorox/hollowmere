/**
 * docs/devlog/24-final.md holds the one final acceptance table: a row for every
 * BRIEF criterion, M0 to M8. Its M2-M6 rows rest on a balance run whose output
 * is committed next to it (24-final-balance.txt), so each verdict is checked
 * against the line the balance report printed: a quoted line that is not in
 * the output, or a PASS where the report printed FAIL, fails this test.
 *
 * The older acceptance docs keep their tables as a dated record, but each one
 * must say at the top that 24-final.md holds the current verdicts, so no stale
 * row reads as the current state.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const DEVLOG = resolve(__dirname, '..', 'docs/devlog');
const FINAL = readFileSync(resolve(DEVLOG, '24-final.md'), 'utf8');
const REPORT_FILE = '24-final-balance.txt';
const REPORT = readFileSync(resolve(DEVLOG, REPORT_FILE), 'utf8');
const REPORT_LINES = REPORT.split('\n').map((l) => l.trim());

interface Row {
  criterion: string;
  verdict: string;
  evidence: string;
}

/** The rows of the table under "## Results". */
function resultRows(md: string): Row[] {
  const section = md.split(/^## Results\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  return section
    .split('\n')
    .filter((l) => l.startsWith('|') && !/^\|\s*-/.test(l) && !/^\|\s*Criterion\s*\|/.test(l))
    .map((l) => {
      const cells = l
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      return { criterion: cells[0], verdict: cells[1], evidence: cells[2] };
    });
}

const rows = resultRows(FINAL);

/** Each balance-judged criterion and the summary line the report prints for it. */
const BALANCE_ROWS: [RegExp, string][] = [
  [/^M2:/, 'M2 first winter:'],
  [/^M3: .*40\+/, 'M3 growth:'],
  [/^M3: .*reason/, 'M3 reasons:'],
  [/^M4:/, 'M4 lifecycle:'],
  [/^M5: .*resource/, 'M5 economy:'],
  [/^M6: .*disaster/, 'M6 disasters:'],
  [/^M6: .*collapse/, 'M6 collapse and recovery:'],
];

describe('docs/devlog/24-final.md', () => {
  it('has one row for every BRIEF criterion, M0 to M8', () => {
    const wanted = [
      /^M0: .*10,000 ticks/,
      /^M1: .*20 years/,
      /^M2: .*first winter/,
      /^M3: .*40\+ people/,
      /^M3: .*logged reason/,
      /^M4: .*age pyramid/,
      /^M5: .*chain exercised/,
      /^M5: .*no resource/,
      /^M6: .*each disaster/,
      /^M6: .*collapse/,
      /^M7: .*four seasons/,
      /^M7: .*placeholders/,
      /^M8: .*inspector/i,
      /^M8: .*500 villagers/,
      /^M8: .*headless/,
    ];
    for (const re of wanted)
      expect(
        rows.filter((r) => re.test(r.criterion)),
        String(re),
      ).toHaveLength(1);
    expect(rows).toHaveLength(wanted.length);
  });

  it('bolds a verdict in every row', () => {
    for (const r of rows) expect(r.verdict, r.criterion).toMatch(/^\*\*.+\*\*/);
  });

  it('states the run size the balance output printed', () => {
    const header = REPORT_LINES.find((l) => l.startsWith('Hollowmere balance'));
    expect(header).toBeDefined();
    const m = /— (\d+)(?: of (\d+))?.* x (\d+) year/.exec(header ?? '');
    expect(m).not.toBeNull();
    const [, ran, of, years] = m ?? [];
    expect(FINAL).toContain(`${ran} of ${of ?? ran} seeds x ${years} years`);
    expect(FINAL).toContain(REPORT_FILE);
  });

  it.each(BALANCE_ROWS)('quotes the report line for %s and agrees with its verdict', (criterion, prefix) => {
    const row = rows.find((r) => criterion.test(r.criterion));
    expect(row, String(criterion)).toBeDefined();
    const printed = REPORT_LINES.find((l) => l.startsWith(prefix));
    expect(printed, `${prefix} in ${REPORT_FILE}`).toBeDefined();
    const quotes = [...(row?.evidence ?? '').matchAll(/"([^"]+)"/g)].map((q) => q[1]);
    const own = quotes.filter((q) => q.startsWith(prefix));
    expect(own.length, `a quote of "${prefix} …"`).toBeGreaterThan(0);
    for (const q of own) expect(printed).toContain(q.replace(/ …$/, ''));
    const judged = /: (PASS|FAIL)\b/.exec(printed ?? '')?.[1];
    expect(row?.verdict).toMatch(new RegExp(`^\\*\\*${judged}\\b`));
  });

  it('names the sim commit the report was run on, and the doc dates its table to that commit', () => {
    const stamp = /^sim commit: ([0-9a-f]{7,40})$/.exec(REPORT_LINES[0] ?? '');
    expect(stamp, `first line of ${REPORT_FILE} is "sim commit: <sha>"`).not.toBeNull();
    const head = FINAL.split(/^## /m)[0];
    expect(head).toContain(`against the sim at commit ${stamp?.[1]}`);
  });

  it('copies the per-seed table from the CSV in the report', () => {
    const csvStart = REPORT_LINES.findIndex((l) => l.startsWith('seed,population,'));
    expect(csvStart).toBeGreaterThanOrEqual(0);
    const cols = REPORT_LINES[csvStart].split(',');
    const csv = REPORT_LINES.slice(csvStart + 1)
      .filter((l) => /^\d+,/.test(l))
      .map((l) => Object.fromEntries(l.split(',').map((v, i) => [cols[i], v])));
    const table =
      FINAL.split(/^Per seed .*$/m)[1]
        ?.trimStart()
        .split(/\n\n/)[0] ?? '';
    const docRows = table
      .split('\n')
      .filter((l) => /^\|\s*\d+\s*\|/.test(l))
      .map((l) =>
        l
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim().replace(/\*\*/g, '')),
      );
    expect(docRows.length, 'one doc row per CSV row').toBe(csv.length);
    for (const [seed, end, peak, y40, starv, disease, food, life, gens, m5] of docRows) {
      const c = csv.find((r) => r.seed === seed);
      expect(c, `seed ${seed} in CSV`).toBeDefined();
      expect([end, peak, y40, starv, disease, food, life, gens], `seed ${seed}`).toEqual([
        c?.population,
        c?.peak,
        c?.yearReached40 === '' ? '-' : c?.yearReached40,
        c?.starvation,
        c?.disease,
        c?.food,
        c?.m4LifeExpectancy,
        c?.m4Generations,
      ]);
      expect(m5.split(' ')[0], `seed ${seed} M5`).toBe(c?.m5Pass === '1' ? 'pass' : 'fail');
    }
  });

  it('lists every failing criterion as a numbered bug', () => {
    const bugs = FINAL.split(/^## Bugs found\s*$/m)[1]?.split(/^## /m)[0] ?? '';
    const items = bugs.split('\n').filter((l) => /^\d+\. \*\*/.test(l));
    for (const r of rows.filter((x) => /^\*\*FAIL/.test(x.verdict))) {
      const milestone = r.criterion.split(':')[0];
      expect(
        items.some((i) => i.includes(`**${milestone}:`)),
        `a bug for ${r.criterion}`,
      ).toBe(true);
    }
  });

  it.each([
    ['the old M5 verdict', /PASS on 4 of 6/],
    ['M6 as never measured', /not evidenced/i],
    ['carried-over M0-M6 verdicts', /did not re-run|were not re-run/i],
  ])('does not keep %s', (_what, stale) => {
    expect(FINAL).not.toMatch(stale);
  });
});

describe('older acceptance docs', () => {
  it.each(['25-acceptance-m5.md', '27-acceptance-m6.md', '29-acceptance-final.md'])(
    '%s points to 24-final.md for the current verdicts before its own table',
    (file) => {
      const md = readFileSync(resolve(DEVLOG, file), 'utf8');
      const head = md.split(/^## /m)[0];
      expect(head).toMatch(/\[[^\]]*\]\(24-final\.md\)/);
      expect(head).toMatch(/superseded/i);
    },
  );
});
