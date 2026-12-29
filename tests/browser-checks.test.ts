/** scripts/browser-checks.mjs: every browser check in one session, on made-up
 *  checks and a made-up browser. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { capFrameRate, loadChecks, runSession, sessionProblems } from '../scripts/browser-checks.mjs';
// @ts-expect-error plain .mjs script, no types
import { checkNames } from '../scripts/check.mjs';

/** A browser that counts how often it was started and which pages are open, and
 *  knows the frame rate each page was capped at. */
function fakeHarness() {
  const capped: number[] = [];
  const seen = { opened: 0, closed: 0, pages: 0 };
  let crash = (): void => {};
  const open = async () => {
    seen.opened++;
    let connected = true;
    crash = () => {
      connected = false;
      seen.pages = 0;
    };
    const newPage = async () => {
      seen.pages++;
      const nth = capped.push(Infinity) - 1;
      const addInitScript = async (script: unknown, fps: number) => {
        if (script === capFrameRate) capped[nth] = fps;
      };
      return { addInitScript, close: async () => void (connected && seen.pages--) };
    };
    const close = async () => void seen.closed++;
    return { base: 'http://localhost:1/', browser: { isConnected: () => connected, newPage }, close };
  };
  return { seen, capped, open, crash: () => crash() };
}

type Open = (options?: object) => Promise<{
  browser: { newPage: () => Promise<unknown> };
  close: () => Promise<void>;
}>;
type Run = (argv: string[], open: Open) => Promise<void>;
const check = (name: string, run: Run, argv: string[] = []) => ({ name, argv, run, measuresRealTime: false, fps: 4 });
const opensPage: Run = async (_argv, open) => void (await (await open()).browser.newPage());
const quiet = { limitMs: 1000, lanes: 1, log: () => {} };
/** Let everything that can run, run. */
const turn = () => new Promise((done) => setTimeout(done, 0));

describe('a session of browser checks', () => {
  it('gives every check a fresh page in the one browser, with its own flags', async () => {
    const { seen, open } = fakeHarness();
    const pagesAtStart: number[] = [];
    const flags: string[][] = [];
    const run: Run = async (argv, openPage) => {
      pagesAtStart.push(seen.pages);
      flags.push(argv);
      await opensPage(argv, openPage);
    };
    const closesItself: Run = async (argv, openPage) => {
      await run(argv, openPage);
      await (await openPage()).close();
    };
    const checks = [check('a', run, ['--x']), check('b', closesItself), check('c', run)];
    const results = await runSession(checks, open, quiet);
    expect(sessionProblems(results)).toEqual([]);
    expect(results.map((r: { name: string }) => r.name)).toEqual(['a', 'b', 'c']);
    expect(pagesAtStart).toEqual([0, 0, 0]); // what a check leaves open is closed before the next
    expect(flags).toEqual([['--x'], [], []]);
    expect(seen).toEqual({ opened: 1, closed: 1, pages: 0 });
  });

  it('runs checks side by side in one browser, each closing its own pages only', async () => {
    const { seen, open } = fakeHarness();
    let pagesLeft = -1;
    const long: Run = async (argv, o) => {
      await opensPage(argv, o);
      await turn();
      await turn();
      pagesLeft = seen.pages;
    };
    const short: Run = async (_argv, o) => {
      const harness = await o();
      await harness.browser.newPage();
      await harness.close();
    };
    const results = await runSession([check('long', long), check('short', short)], open, { ...quiet, lanes: 2 });
    expect(sessionProblems(results)).toEqual([]);
    expect(pagesLeft).toBe(1);
    expect(seen).toEqual({ opened: 1, closed: 1, pages: 0 });
  });

  it('gives a check that measures real time the browser to itself', async () => {
    const { open } = fakeHarness();
    let running = 0;
    const beside: Record<string, number> = {};
    const named = (name: string, measuresRealTime: boolean) => {
      const run: Run = async () => {
        running++;
        await turn();
        beside[name] = Math.max(beside[name] ?? 0, running - 1);
        running--;
      };
      return { ...check(name, run), measuresRealTime };
    };
    const checks = [named('a', false), named('pace', true), named('b', false), named('memory', true)];
    const results = await runSession(checks, open, { ...quiet, lanes: 2 });
    expect(beside).toMatchObject({ pace: 0, memory: 0, a: 1 });
    expect(results.map((r: { name: string }) => r.name)).toEqual(['a', 'pace', 'b', 'memory']);
  });

  it('starts a new browser after a crash', async () => {
    const { seen, open, crash } = fakeHarness();
    const crashes: Run = async (argv, o) => {
      await opensPage(argv, o);
      crash();
      throw new Error('the browser is gone');
    };
    const results = await runSession([check('crashes', crashes), check('next', opensPage)], open, quiet);
    expect(sessionProblems(results)).toEqual(['crashes: the browser is gone']);
    expect(seen).toEqual({ opened: 2, closed: 2, pages: 0 });
  });

  it('runs the checks after a failed one, and names the failure', async () => {
    const { seen, open } = fakeHarness();
    const bad: Run = async (argv, o) => {
      await opensPage(argv, o);
      throw new Error('the smoke stands still');
    };
    const results = await runSession([check('bad', bad), check('good', opensPage)], open, quiet);
    expect(results.map((r: { problem: string | null }) => r.problem)).toEqual(['the smoke stands still', null]);
    expect(sessionProblems(results)).toEqual(['bad: the smoke stands still']);
    expect(seen).toEqual({ opened: 1, closed: 1, pages: 0 });
  });

  it('fails a check that never ends, closes its pages and opens no more for it', async () => {
    const { seen, open } = fakeHarness();
    let openLate: () => Promise<void> = async () => {};
    const stuck: Run = async (argv, o) => {
      openLate = () => opensPage(argv, o);
      await opensPage(argv, o);
      await new Promise(() => {});
    };
    const results = await runSession([check('stuck', stuck), check('next', opensPage)], open, {
      ...quiet,
      limitMs: 20,
    });
    expect(sessionProblems(results)).toEqual(['stuck: not done after 0.02 s']);
    await expect(openLate()).rejects.toThrow('this check is over');
    expect(seen).toEqual({ opened: 1, closed: 1, pages: 0 });
  });

  it('says all of a long reason when it happens, and its first lines at the end', async () => {
    const { open } = fakeHarness();
    const said: string[] = [];
    const wordy: Run = async () => {
      throw new Error(['a house cut', 'b house cut', 'c house cut', 'd house cut', 'e house cut'].join('\n'));
    };
    const results = await runSession([check('framing', wordy)], open, { ...quiet, log: (s: string) => said.push(s) });
    expect(said.join('\n')).toContain('e house cut');
    expect(sessionProblems(results)).toEqual([
      'framing: a house cut\nb house cut\nc house cut\n  and 2 more lines, above',
    ]);
  });

  it('fails every check when no browser starts', async () => {
    const open = async () => {
      throw new Error('no chromium');
    };
    const results = await runSession([check('a', opensPage), check('b', opensPage)], open, quiet);
    expect(sessionProblems(results)).toEqual(['a: no chromium', 'b: no chromium']);
  });

  it('refuses a check that needs a browser of another kind', async () => {
    const { open } = fakeHarness();
    const run: Run = async (_argv, o) => void (await o({ gpu: 'hardware' }));
    expect(sessionProblems(await runSession([check('bench', run)], open, quiet))).toEqual([
      expect.stringMatching(/^bench: .*its own browser/),
    ]);
  });
});

describe('a page beside others', () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A window at 60 fps with the cap on it, and `seconds` of its frames. */
  function cappedPage(fps: number) {
    const native: ((now: number) => void)[] = [];
    const page = {
      requestAnimationFrame: (cb: (now: number) => void) => native.push(cb),
      cancelAnimationFrame: (_id: number) => {},
    };
    vi.stubGlobal('window', page);
    capFrameRate(fps);
    let frame = 0;
    const play = (seconds: number) => {
      for (const end = frame + seconds * 60; frame < end; frame++)
        for (const cb of native.splice(0)) cb((frame * 1000) / 60);
    };
    return { page, play };
  }

  it('draws at most so many frames a second, every loop on the page in each', () => {
    const { page, play } = cappedPage(12);
    const drawn = { map: 0, panels: 0 };
    const loop = (key: 'map' | 'panels') => () => {
      drawn[key]++;
      page.requestAnimationFrame(loop(key));
    };
    page.requestAnimationFrame(loop('map'));
    page.requestAnimationFrame(loop('panels'));
    play(10);
    expect(drawn.map).toBeGreaterThan(90);
    expect(drawn.map).toBeLessThanOrEqual(120);
    expect(drawn.panels).toBe(drawn.map);
  });

  it('draws no frame that was cancelled', () => {
    const { page, play } = cappedPage(12);
    const drawn: string[] = [];
    const cancelled = page.requestAnimationFrame(() => drawn.push('cancelled'));
    page.requestAnimationFrame(() => drawn.push('kept'));
    page.cancelAnimationFrame(cancelled);
    play(1);
    expect(drawn).toEqual(['kept']);
  });

  it('is capped at the frame rate of its check, and so is one alone', async () => {
    const { open, capped } = fakeHarness();
    const checks = [check('beside', opensPage), { ...check('pace', opensPage), measuresRealTime: true, fps: 18 }];
    await runSession(checks, open, quiet);
    expect(capped).toEqual([18, 4]); // the real-time check goes first
  });
});

describe('a check named for the session', () => {
  let root = '';
  const write = (path: string, text: string) => writeFileSync(join(root, path), text);
  const passes = 'export async function run() {}\n';

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'browser-checks-'));
    mkdirSync(join(root, 'scripts/checks.d'), { recursive: true });
    const scripts = {
      'check-well': 'node scripts/check-well.mjs',
      'check-watch': 'node scripts/check-well.mjs --speed 3 --watch 30',
      build: 'vite build && npm run typecheck',
    };
    write('package.json', JSON.stringify({ scripts }));
    write('scripts/check-well.mjs', passes);
    write('scripts/check-new.mjs', `${passes}export const measuresRealTime = true;\nexport const fps = 18;\n`);
    write('scripts/check-alone.mjs', 'globalThis.startedOnImport = true;\n');
    write('scripts/checks.d/new.json', '{ "run": "scripts/check-new.mjs", "args": ["--seed", "7"], "about": "New" }');
    write('scripts/checks.d/alone.json', '{ "run": "scripts/check-alone.mjs", "about": "Runs by itself only" }');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('is one new script and its entry in checks.d away, settings and flags included', async () => {
    const [added] = await loadChecks(['new'], root);
    expect(added).toMatchObject({ name: 'new', argv: ['--seed', '7'], measuresRealTime: true, fps: 18 });
    const { open } = fakeHarness();
    expect(sessionProblems(await runSession([added], open, quiet))).toEqual([]);
  });

  it('may be given as the command that runs it alone, which the ratchet can follow', async () => {
    const given = ['npm run check-well', 'npm run -s check-watch', 'npx tsx scripts/check-new.mjs --seed 8'];
    expect(await loadChecks(given, root)).toMatchObject([
      { name: 'check-well', argv: [], measuresRealTime: false, fps: 4 },
      { name: 'check-watch', argv: ['--speed', '3', '--watch', '30'] },
      { name: 'check-new --seed 8', argv: ['--seed', '8'], measuresRealTime: true, fps: 18 },
    ]);
  });

  it.each([
    ['an unknown name', 'wel', /no check "wel"; there are: alone, new/],
    ['an unknown npm script', 'npm run check-wel', /no script check-wel in package\.json/],
    ['an inherited property', 'npm run toString', /no script toString/],
    ['an npm script that is no check', 'npm run build', /not one script/],
    ['a script that is not there', 'npx tsx scripts/check-gone.mjs', /scripts\/check-gone\.mjs does not exist/],
    ['a path out of scripts/', 'npx tsx scripts/../evil.mjs', /not one script/],
  ])('is refused, not skipped: %s', async (_what, given, why) => {
    await expect(loadChecks([given], root)).rejects.toThrow(why);
  });

  it('is refused, and not started, when it cannot share a browser', async () => {
    await expect(loadChecks(['new', 'alone'], root)).rejects.toThrow(/check-alone\.mjs exports no run\(argv, open\)/);
    expect(globalThis).not.toHaveProperty('startedOnImport');
  });

  it('is refused twice in one session: both would write the same frames', async () => {
    await expect(loadChecks(['new', 'npm run check-well', 'new'], root)).rejects.toThrow('new is named twice');
  });
});

describe('the session of this repo', () => {
  it('can run every registered check', async () => {
    const names: string[] = checkNames();
    expect((await loadChecks(names)).map((c: { name: string }) => c.name)).toEqual(names);
  });

  it('fails and names the registered checks when none is asked for', () => {
    const run = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/browser-checks.mjs'], {
      encoding: 'utf8',
      timeout: 60_000,
    });
    expect(run.status).toBe(1);
    for (const name of checkNames()) expect(run.stderr).toContain(`  ${name}: `);
  });

  // The ratchet reads a step's command for the files and npm scripts it names.
  // A registered name would hide the check's script from it.
  it('is given commands in a gate step, never registered names', () => {
    const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
    const { verify } = JSON.parse(readFileSync('wololo.config.json', 'utf8')) as {
      verify: { steps: { name: string; run?: string }[] };
    };
    const hidesOne = (command: string) => {
      const given = /scripts\/browser-checks\.mjs(.*)$/.exec(command)?.[1] ?? '';
      return given.replace(/"[^"]*\s[^"]*"/g, '').trim() !== '';
    };
    const session = 'npx tsx scripts/browser-checks.mjs';
    expect(hidesOne(`${session} "npm run check-well" fire`)).toBe(true);
    expect(hidesOne(`${session} "npm run check-well" "npx tsx scripts/check-fire.mjs"`)).toBe(false);
    const commands = [...Object.values(scripts), ...verify.steps.map((s) => s.run ?? '')];
    expect(commands.filter(hidesOne)).toEqual([]);
  });
});
