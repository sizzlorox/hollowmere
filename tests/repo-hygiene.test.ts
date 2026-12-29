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
          return (
            !sibling ||
            first !==
              `// Hand-written typings for ./${sibling}: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.`
          );
        })
        .map((f) => `${dir}/${f}`),
    );
    expect(unmarked).toEqual([]);
  });

  // The lifecycle verify scripts are real gate checks (wololo.config.json
  // verify steps and npm run verify). They live in scripts/, not loose at the
  // repo root where they read as strays, and each says what it proves.
  it('keeps the verify-*.mts checks in scripts/ with a header, none at the root', () => {
    expect(readdirSync(root).filter((f) => /^verify[_-].*\.m?[jt]s$/.test(f))).toEqual([]);
    for (const name of ['verify-min', 'verify-fast', 'verify-lifecycle']) {
      const path = join(root, 'scripts', `${name}.mts`);
      expect(existsSync(path), path).toBe(true);
      expect(readFileSync(path, 'utf8'), path).toMatch(
        /^\/\*\*\r?\n \* scripts\/verify-[a-z]+\.mts: .+\r?\n(?: \*.*\r?\n)*? \* Proves:/,
      );
    }
  });

  it('points every tsx command in package.json and wololo.config.json at a file that exists', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const cfg = JSON.parse(readFileSync(join(root, 'wololo.config.json'), 'utf8')) as {
      verify: { steps: { run?: string }[] };
    };
    const commands = [...Object.values(pkg.scripts), ...cfg.verify.steps.map((s) => s.run ?? '')];
    const targets = commands.flatMap((c) => [...c.matchAll(/\btsx\s+(\S+\.m?ts)\b/g)].map((m) => m[1]));
    expect(targets).toContain('scripts/verify-lifecycle.mts');
    expect(targets.filter((t) => !existsSync(join(root, t)))).toEqual([]);
  });

  // A gate step that opens a browser must say so: wololo then gives it the
  // run's browser turn instead of running it beside another gate's browser.
  it('marks every gate step that runs a browser script with browser: true', () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    const cfg = JSON.parse(readFileSync(join(root, 'wololo.config.json'), 'utf8')) as {
      verify: { steps: { name: string; run?: string; browser?: boolean }[] };
    };
    const opensBrowser = (command: string): boolean => {
      const script = /\bnpm run (?:-s )?([\w:-]+)/.exec(command)?.[1];
      const file = /\bscripts\/[\w-]+\.mjs\b/.exec(script ? pkg.scripts[script] : command)?.[0];
      return !!file && /\bopenHarness\b|from 'playwright'/.test(readFileSync(join(root, file), 'utf8'));
    };
    const browserSteps = cfg.verify.steps.filter((s) => s.run && opensBrowser(s.run));
    expect(browserSteps.map((s) => s.name)).toContain('browser-checks');
    expect(browserSteps.filter((s) => !s.browser).map((s) => s.name)).toEqual([]);
  });

  // Nothing may emit .d.ts or .js next to sources: both tsconfigs stay noEmit
  // with no declaration output.
  it('keeps every tsconfig from emitting files', () => {
    for (const path of ['tsconfig.json', 'src/sim/tsconfig.json']) {
      const text = readFileSync(join(root, path), 'utf8');
      expect(text, path).toMatch(/"noEmit":\s*true/);
      expect(text, path).not.toMatch(/"(declaration|emitDeclarationOnly|composite|outDir)"\s*:/);
    }
  });
});
