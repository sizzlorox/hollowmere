/**
 * A check script started through a linked folder (a junction or symlink) did
 * nothing and exited 0, so its gate step passed without checking anything:
 * Node follows the link for import.meta.url and not for process.argv[1].
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const SCRIPTS = resolve('scripts');

describe('a script knows it was started, however its folder is reached', () => {
  let dir = '';
  let link = '';
  /** A file where check-dusk wants its output folder: it fails before any browser. */
  let taken = '';

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'linked scripts '));
    link = join(dir, 'scripts');
    symlinkSync(SCRIPTS, link, 'junction');
    taken = join(dir, 'taken');
    writeFileSync(taken, '');
  });

  afterAll(() => {
    unlinkSync(link); // the link alone, never what it points at
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(['direct', 'linked'])(
    'check-dusk runs its check when started by the %s path',
    (way) => {
      const script = join(way === 'linked' ? link : SCRIPTS, 'check-dusk.mjs');
      const run = spawnSync(process.execPath, [script, '--out', taken], { encoding: 'utf8', timeout: 60_000 });
      expect(run.stderr).toContain('check-dusk: EEXIST');
      expect(run.status).toBe(1);
    },
    90_000,
  );

  it('no script compares process.argv[1] itself: they all ask is-main.mjs', () => {
    const own = readdirSync(SCRIPTS)
      .filter((f) => /\.(mjs|js|mts)$/.test(f) && f !== 'is-main.mjs')
      .filter((f) => readFileSync(join(SCRIPTS, f), 'utf8').includes('process.argv[1]'));
    expect(own).toEqual([]);
  });
});
