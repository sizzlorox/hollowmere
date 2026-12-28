/**
 * docs/notes/banished.md: the genre research notes the plan points at.
 * The notes must cover the four Banished-style loops (food, winter,
 * population, job assignment), every repo path they cite must exist (so the
 * notes cannot drift from the code), and docs/PLAN.md must link to them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..');
const NOTES = resolve(ROOT, 'docs/notes/banished.md');
const PLAN = resolve(ROOT, 'docs/PLAN.md');

function headings(md: string): string[] {
  return md
    .split('\n')
    .filter((line) => /^#{2,3} /.test(line))
    .map((line) => line.replace(/^#+ /, '').toLowerCase());
}

describe('docs/notes/banished.md', () => {
  const notes = readFileSync(NOTES, 'utf8');

  it.each(['food', 'winter', 'population', 'job assignment'])('has a section on the %s loop', (loop) => {
    expect(headings(notes).some((h) => h.includes(loop))).toBe(true);
  });

  it('cites only repo paths that exist', () => {
    const cited = [...notes.matchAll(/`((?:src|data|docs|tests|scripts)\/[^`\s]+)`/g)].map((m) => m[1]);
    expect(cited.length).toBeGreaterThan(0);
    const missing = cited.filter((p) => !existsSync(resolve(ROOT, p)));
    expect(missing).toEqual([]);
  });

  it('has relative links that all resolve', () => {
    const links = [...notes.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)]
      .map((m) => m[1])
      .filter((l) => !/^https?:/.test(l));
    expect(links.length).toBeGreaterThan(0);
    const broken = links.filter((l) => !existsSync(resolve(dirname(NOTES), l)));
    expect(broken).toEqual([]);
  });

  it('is linked from docs/PLAN.md with a link that resolves', () => {
    const plan = readFileSync(PLAN, 'utf8');
    const targets = [...plan.matchAll(/\]\(([^)\s]*banished\.md)\)/g)].map((m) => m[1]);
    expect(targets.length).toBeGreaterThan(0);
    for (const t of targets) expect(existsSync(resolve(dirname(PLAN), t)), t).toBe(true);
  });
});
