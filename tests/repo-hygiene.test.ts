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

  // The scripts/*.d.ts and data/sim.d.ts files are hand-written typings for
  // .js/.json siblings, not compiler output. Each says so in its first line, so
  // nobody mistakes them for a stray emit and deletes them (tsc then fails TS7016).
  it('marks every scripts/ and data/ .d.ts as hand-written typings for its sibling', () => {
    const unmarked = ['scripts', 'data'].flatMap((dir) =>
      readdirSync(join(root, dir))
        .filter((f) => f.endsWith('.d.ts'))
        .filter((f) => {
          const base = f.slice(0, -'.d.ts'.length);
          const sibling = ['.js', '.json'].map((ext) => `${base}${ext}`).find((s) => existsSync(join(root, dir, s)));
          const first = readFileSync(join(root, dir, f), 'utf8').split(/\r?\n/, 1)[0];
          return !sibling || first !== `// Hand-written typings for ./${sibling}: not generated (tsc runs with noEmit). See tsconfig.json.`;
        })
        .map((f) => `${dir}/${f}`),
    );
    expect(unmarked).toEqual([]);
  });

  // Nothing may emit .d.ts or .js next to sources: both tsconfigs stay noEmit
  // with no declaration output, and the root one documents the typings.
  it('keeps every tsconfig from emitting files', () => {
    for (const path of ['tsconfig.json', 'src/sim/tsconfig.json']) {
      const text = readFileSync(join(root, path), 'utf8');
      expect(text, path).toMatch(/"noEmit":\s*true/);
      expect(text, path).not.toMatch(/"(declaration|emitDeclarationOnly|composite|outDir)"\s*:/);
    }
    expect(readFileSync(join(root, 'tsconfig.json'), 'utf8')).toMatch(/Hand-written typings/);
  });
});
