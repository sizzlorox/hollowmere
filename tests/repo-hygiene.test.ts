import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(__dirname, '..');

function testSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return testSources(p);
    return e.name.endsWith('.ts') ? [readFileSync(p, 'utf8')] : [];
  });
}

describe('repo hygiene', () => {
  it('keeps no stale diff dump at the repo root', () => {
    expect(existsSync(join(root, 'diff_full.txt'))).toBe(false);
  });

  it('keeps a scripts/*.d.ts only when a .js sibling exists and TS imports it', () => {
    const sources = testSources(join(root, 'tests')).join('\n');
    const decls = readdirSync(join(root, 'scripts')).filter((f) => f.endsWith('.d.ts'));
    const stray = decls.filter((d) => {
      const base = d.slice(0, -'.d.ts'.length);
      const hasJs = existsSync(join(root, 'scripts', `${base}.js`));
      const imported = sources.includes(`scripts/${base}.js'`) || sources.includes(`scripts/${base}'`);
      return !hasJs || !imported;
    });
    expect(stray).toEqual([]);
  });
});
