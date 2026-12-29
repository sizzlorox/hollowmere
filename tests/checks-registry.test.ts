/** scripts/check.mjs: `npm run check -- <name>` runs what scripts/checks.d/<name>.json registers. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { checkNames, readCheck } from '../scripts/check.mjs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };

/** The command package.json gives `npm run check`, with `args` behind it. */
function npmRunCheck(...args: string[]) {
  const [program, ...own] = pkg.scripts.check.split(' ');
  expect(program).toBe('node');
  return spawnSync(process.execPath, [...own, ...args], { encoding: 'utf8', timeout: 60_000 });
}

describe('a registered check', () => {
  let root = '';
  const register = (file: string, entry: unknown) =>
    writeFileSync(join(root, 'scripts/checks.d', file), typeof entry === 'string' ? entry : JSON.stringify(entry));

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'checks registry '));
    mkdirSync(join(root, 'scripts/checks.d'), { recursive: true });
    writeFileSync(join(root, 'scripts/new-check.mjs'), '');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('is one new file away: nothing else names it', () => {
    register('new.json', { run: 'scripts/new-check.mjs', args: ['--seed', '7'], about: 'Something new' });
    expect(checkNames(root)).toEqual(['new']);
    expect(readCheck('new', root)).toEqual({
      name: 'new',
      file: join(root, 'scripts/new-check.mjs'),
      args: ['--seed', '7'],
      about: 'Something new',
    });
  });

  it.each([
    ['no JSON', '{', /JSON/],
    ['a script that is not there', { run: 'scripts/gone.mjs', about: 'x' }, /scripts\/gone\.mjs/],
    ['a script outside scripts/', { run: 'scripts/../evil.mjs', about: 'x' }, /"run"/],
    ['flags in one string', { run: 'scripts/new-check.mjs', args: '--seed 7', about: 'x' }, /"args"/],
    ['nothing said about it', { run: 'scripts/new-check.mjs' }, /"about"/],
    ['a misspelt key', { run: 'scripts/new-check.mjs', arg: [], about: 'x' }, /"arg"/],
  ])('is refused with %s, by the name of its file', (_what, entry, why) => {
    register('bad.json', entry);
    expect(() => readCheck('bad', root)).toThrow(why);
    expect(() => readCheck('bad', root)).toThrow('checks.d/bad.json');
  });

  it('is found by its own name only, never by a path', () => {
    expect(() => readCheck('../../package', root)).toThrow('no check "../../package"');
    expect(() => readCheck('toString', root)).toThrow('no check "toString"');
  });
});

describe('npm run check', () => {
  it('runs the script as if started itself, flags included, and exits as it does', () => {
    const run = npmRunCheck('layout', '--day', 'not a day');
    expect(run.stderr).toContain('check-layout: usage: check-layout');
    expect(run.stderr).toContain('got --day');
    expect(run.status).toBe(1);
  });

  it.each([[[]], [['no-such-check']]])('fails and names the checks there are, given %j', (args) => {
    const run = npmRunCheck(...args);
    expect(run.status).toBe(1);
    for (const name of checkNames()) expect(run.stderr).toContain(name);
  });
});

describe('the checks of this repo', () => {
  it('are all well registered, the ones run by hand among them', () => {
    const names: string[] = checkNames();
    expect(names).toEqual(expect.arrayContaining(['fire', 'flood', 'harvest', 'layout']));
    for (const name of names) expect(readCheck(name).name).toBe(name);
  });

  it('are started one way: no npm script runs a registered command too', () => {
    const own = Object.values(pkg.scripts).map((s) => s.replace(/^(node|tsx) /, ''));
    const registered = (checkNames() as string[]).map((name) => {
      const { run, args = [] } = JSON.parse(readFileSync(resolve('scripts/checks.d', `${name}.json`), 'utf8'));
      return [run, ...args].join(' ');
    });
    expect(registered.filter((command) => own.includes(command))).toEqual([]);
  });

  // The gate's ratchet guards the script files a step's command names. Behind
  // `npm run check -- <name>` it would see scripts/check.mjs only, and the
  // check itself could be weakened unseen.
  it('are named by file in a gate step, not by registered name', () => {
    const { verify } = JSON.parse(readFileSync('wololo.config.json', 'utf8')) as {
      verify: { steps: { name: string; run?: string }[] };
    };
    const hidden = /\bnpm run (?:-s )?check(?![\w-])|scripts\/check\.mjs/;
    expect('npm run -s check -- fire').toMatch(hidden);
    expect('npm run check-save').not.toMatch(hidden);
    expect(verify.steps.filter((s) => hidden.test(s.run ?? '')).map((s) => s.name)).toEqual([]);
  });
});
