/** scripts/browser-checks.mjs: every browser check in one session, on made-up
 *  checks and a made-up browser. */
import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { capFrameRate, checkOf, loadCheck, runSession, sessionProblems } from '../scripts/browser-checks.mjs';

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

describe('the checks named on the command line', () => {
  const scripts = {
    'check-well': 'node scripts/check-well.mjs',
    'check-watch': 'node scripts/screenshot.mjs --speed 3 --watch 30',
    build: 'vite build && npm run typecheck',
  };

  it('are npm scripts: the file and flags of each come from package.json', () => {
    expect(checkOf('npm run check-well', scripts)).toEqual({ name: 'check-well', file: 'check-well.mjs', argv: [] });
    expect(checkOf('npm run check-watch', scripts)).toEqual({
      name: 'check-watch',
      file: 'screenshot.mjs',
      argv: ['--speed', '3', '--watch', '30'],
    });
  });

  it('are refused when they are no check script, not skipped', () => {
    expect(() => checkOf('npm run check-wel', scripts)).toThrow('no script check-wel in package.json');
    expect(() => checkOf('npm run build', scripts)).toThrow(/not one script/);
    expect(() => checkOf('check-well', scripts)).toThrow(/npm run <script>/);
  });
});

describe('the gate', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> };
  const { verify } = JSON.parse(readFileSync('wololo.config.json', 'utf8')) as {
    verify: { steps: { name: string; run?: string; paths?: string[]; when?: string }[] };
  };
  const named = [...(scripts['browser-checks'] ?? '').matchAll(/"(npm run [\w-]+)"/g)].map((m) => m[1]);
  /** Checks a person starts by hand: no gate runs them. */
  const BY_HAND = ['check-fire', 'check-flood', 'check-harvest', 'check-layout'];

  it('runs every check script in the session, except the ones run by hand', () => {
    const files = readdirSync('scripts').flatMap((f) => /^(check-.*)\.mjs$/.exec(f)?.[1] ?? []);
    const wanted = [...files.filter((f) => !BY_HAND.includes(f)), 'check-watch', 'check-watch-days'];
    expect(named.map((n) => checkOf(n, scripts).name).sort()).toEqual(wanted.sort());
  });

  it('runs the session whatever changed, at every stage', () => {
    const step = verify.steps.find((s) => s.name === 'browser-checks');
    expect(step).toMatchObject({ run: 'npm run browser-checks', browser: true, when: 'always' });
    expect(step?.paths).toBeUndefined();
  });

  it('can load each of them', async () => {
    expect(named).not.toEqual([]);
    for (const command of named) expect((await loadCheck(command, scripts)).run, command).toBeTypeOf('function');
  });
});
