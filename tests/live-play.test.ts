/**
 * scripts/live-play.mts plays a served game (the deployed Pages one by default)
 * to a date. The exit codes are checked on the real script driving a real
 * browser over a small stand-in page: the game's hooks, HUD, speed buttons and
 * chronicle, with a clock fast enough for a test.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PAGES_URL,
  gameUrl,
  hudTotals,
  mergeCouncil,
  parseArgs,
  watchErrors,
  type Cdp,
} from '../scripts/live-play.mjs';
import { hudStatus, hudStocks } from '../src/renderer/hud';
import { tickDateLabel, tickOfDate } from '../src/ui/calendar';
import { SPEEDS } from '../src/ui/types';
import { LIVESTOCK_ID_BASE } from '../src/worker/render-livestock';
import { renderClimate, type SimRenderState } from '../src/worker/render-state';

const DAY = 1440;

describe('live-play dates', () => {
  it('reads a game date as the HUD counts it, from Y1 M1 D1 00:00', () => {
    expect(tickOfDate('Y1 M1 D1')).toBe(0);
    expect(tickOfDate('Y1 M2 D6')).toBe(35 * DAY);
    expect(tickOfDate('Y2 M1 D1 06:30')).toBe(360 * DAY + 390);
  });

  it('takes the first year, month and day for what is left out, in any case', () => {
    expect(tickOfDate('m1 d5')).toBe(4 * DAY);
    expect(tickOfDate('16:30')).toBe(990);
    expect(tickOfDate('Y3')).toBe(720 * DAY);
  });

  it.each(['', 'soon', 'Y0 M1 D1', 'M13', 'D31', 'D0', '24:00', '12:60', 'D1 M1', '5'])('refuses "%s"', (text) => {
    expect(() => tickOfDate(text)).toThrow('not a game date');
  });

  it('writes a tick as the date it reads back', () => {
    expect(tickDateLabel(35 * DAY + 990)).toBe('Y1 M2 D6 16:30');
    expect(tickOfDate(tickDateLabel(1_234_567))).toBe(1_234_567);
  });
});

describe('live-play arguments', () => {
  it('plays the deployed game at 100x unless told otherwise', () => {
    expect(parseArgs(['--until', 'M1 D5'])).toMatchObject({
      url: PAGES_URL,
      seed: null,
      speed: 100,
      until: 4 * DAY,
      shots: [],
    });
  });

  it('reads every flag, with the shots in game order and once each', () => {
    const args = parseArgs([
      '--url',
      'http://localhost:4173/',
      '--seed',
      '7',
      '--speed',
      '10',
      '--until',
      'D2',
      '--shots',
      '19:30, D1 16:30,16:30',
      '--out',
      'out/x',
      '--max-minutes',
      '0.5',
    ]);
    expect(args).toEqual({
      url: 'http://localhost:4173/',
      seed: 7,
      speed: 10,
      until: DAY,
      shots: [990, 1170],
      out: 'out/x',
      maxMinutes: 0.5,
    });
  });

  it.each([
    [[], '--until'],
    [['--until'], '--until needs a value'],
    [['--until', 'D5', '--report', ''], '--report needs a value'],
    [['--until', '--shots', 'D1'], '--until needs a value'],
    [['--until', 'D5', '--sped', '3'], 'unknown argument --sped'],
    [['--until', 'D5', '--speed', '0'], '--speed'],
    [['--until', 'D5', '--speed', '7'], '--speed'],
    [['--until', 'D5', '--seed', '-1'], '--seed'],
    [['--until', 'D5', '--max-minutes', '0'], '--max-minutes'],
    [['--until', 'D5', '--max-minutes', 'x'], '--max-minutes'],
    [['--until', 'D5', '--url', 'localhost:4173'], '--url'],
    [['--until', 'D5', '--shots', 'D5 00:01'], 'after --until'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseArgs(argv)).toThrow(message);
  });

  it('keeps what the url already asks for and opens the game paused', () => {
    expect(gameUrl('http://localhost:1/game/?debug=1', 7)).toBe('http://localhost:1/game/?debug=1&speed=0&seed=7');
    expect(gameUrl(PAGES_URL, null)).toBe(`${PAGES_URL}?speed=0`);
  });
});

describe('live-play page errors', () => {
  /** What is reported when the browser says `events`. */
  async function reported(...events: [string, object][]): Promise<string[]> {
    let tell: Parameters<Cdp['on']>[0] = () => {};
    const errors: string[] = [];
    await watchErrors({ send: async () => ({}), on: (listener) => void (tell = listener), close: () => {} }, (e) =>
      errors.push(e),
    );
    for (const [method, params] of events) tell(method, params);
    return errors;
  }

  it('reports a page whose renderer the browser killed', async () => {
    expect(await reported(['Inspector.targetCrashed', {}])).toEqual([expect.stringContaining('crashed')]);
  });

  it('reports console.error and no other logging', async () => {
    const say = (type: string): [string, object] => [
      'Runtime.consoleAPICalled',
      { type, args: [{ value: 'the well' }, { description: 'Error: dry' }] },
    ];
    expect(await reported(say('error'))).toEqual(['console.error: the well Error: dry']);
    expect(await reported(say('log'), say('warning'))).toEqual([]);
  });

  it('names the address of a request that failed, and lets a cancelled one go', async () => {
    const sent: [string, object] = [
      'Network.requestWillBeSent',
      { requestId: '1', request: { url: 'http://x/tile.png' } },
    ];
    const failed = (canceled: boolean): [string, object] => [
      'Network.loadingFailed',
      { requestId: '1', errorText: 'net::ERR_FAILED', canceled },
    ];
    expect(await reported(sent, failed(false))).toEqual(['failed to load (net::ERR_FAILED): http://x/tile.png']);
    expect(await reported(sent, failed(true))).toEqual([]);
  });

  it('reports a missing file, but not the icon the browser asks for by itself', async () => {
    const answer = (url: string, status: number): [string, object] => [
      'Network.responseReceived',
      { response: { url, status } },
    ];
    expect(await reported(answer('http://x/tile.png', 404), answer('http://x/ok.png', 200))).toEqual([
      '404 http://x/tile.png',
    ]);
    expect(await reported(answer('http://x/favicon.ico', 404))).toEqual([]);
  });
});

describe('live-play council log', () => {
  const e = (decision: string) => ({ date: 'Y1 M1', decision, reasons: [] });

  it('keeps entries the panel has dropped, and counts equal orders as often as they were made', () => {
    const known = [e('build house'), e('dig well'), e('build house')]; // newest first, as the panel lists them
    expect(mergeCouncil([], known)).toEqual(known);
    expect(mergeCouncil(known, known)).toEqual(known);
    expect(mergeCouncil(known, [e('build house'), e('build house'), e('dig well')])).toEqual([
      e('build house'),
      ...known,
    ]);
  });
});

describe('live-play HUD totals', () => {
  /** The strip as the game writes it, for a town of 13 with `herd` animals of its own. */
  function strip(herd: number, over: object = {}): string {
    const animals = [
      ...Array(356).fill({ id: 3 }),
      ...Array.from({ length: herd }, (_, i) => ({ id: LIVESTOCK_ID_BASE + i })),
    ];
    const stocks = {
      food: 1993.4,
      firewood: 300,
      firewoodDays: 12,
      materials: [{ id: 'log', amount: 40 }],
      tools: 5,
      clothing: 6,
    };
    const state = {
      season: 0,
      year: 0,
      month: 0,
      dayOfMonth: 3,
      timeOfDay: 720,
      population: 13,
      people: { adults: 9, children: 4 },
      climate: renderClimate(null),
      buildings: [{}, {}],
      animals,
      stocks,
      ...over,
    } as unknown as SimRenderState;
    return [hudStatus(state, 20268), hudStocks(state)].filter((row) => row !== null).join('\n');
  }

  it("reads back what the game's own HUD writes", () => {
    expect(hudTotals(strip(5))).toEqual({
      buildings: 2,
      people: 13,
      food: 1993,
      firewood: 300,
      wildAnimals: 356,
      herd: 5,
    });
  });

  it('counts no herd where the HUD names none', () => {
    expect(hudTotals(strip(0))).toMatchObject({ wildAnimals: 356, herd: 0 });
  });

  it('has null, not 0, for what the HUD does not show', () => {
    expect(hudTotals(strip(5, { stocks: undefined }))).toMatchObject({ people: 13, food: null, firewood: null });
    expect(hudTotals('')).toEqual({
      buildings: null,
      people: null,
      food: null,
      firewood: null,
      wildAnimals: null,
      herd: null,
    });
  });
});

/** The parts of the game's page the script uses.`fault` runs once the clock does. */
const page = (fault: string) => `<!doctype html><body>
<div id="hud"></div>
${SPEEDS.map((s) => `<button data-speed="${s}">${s}</button>`).join('')}
<div id="chronicle"><button data-chronicle-filter="council">council</button><div id="list">
<div class="chronicle-entry" data-category="births"><span class="chronicle-date">Y1 M1</span><span class="chronicle-decision">Ada is born</span></div></div></div>
<script>
  let tick = 360, speed = 0, stop = Infinity, stopped = () => {};
  const pauseAt = (at) => new Promise((ok) => { stop = at; stopped = ok; });
  const seed = Number(new URLSearchParams(location.search).get('seed') ?? 42);
  const draw = () => { document.getElementById('hud').textContent = 'Year 1 M1 day 1 · 8 people · ' + (tick < 1440 ? '6 buildings (2 sites)' : '4 buildings') + ' · map: 3 animals, 2 herd\\nfood ' + (tick < 1440 ? 2107 : 2050) + ' kg · firewood 300 kg (9 winter days)'; };
  window.Hollowmere = { urlParams: { seed }, pauseAt, status: () => ({ ready: true, tickCount: tick, day: Math.floor(tick / 1440), errors: [] }) };
  for (const b of document.querySelectorAll('[data-speed]')) b.onclick = () => { speed = Number(b.dataset.speed); if (speed) { ${fault} } };
  document.querySelector('[data-chronicle-filter]').onclick = () => {
    document.getElementById('list').innerHTML = '<div class="chronicle-entry" data-category="council"><span class="chronicle-date">Y1 M1</span> <span class="chronicle-decision">Build a well</span><div class="chronicle-reason">water is far</div></div>';
  };
  draw();
  setInterval(() => {
    if (speed === 0) return;
    tick = Math.min(stop, tick + speed / 10);
    draw();
    if (tick === stop) { speed = 0; stop = Infinity; stopped(); }
  }, 20);
</script>`;

const PAGES: Record<string, string> = {
  '/ok': page(''),
  '/throws': page("setTimeout(() => { throw new Error('the mill fell over') })"),
  '/missing': page("fetch('/no-such-tile.png')"),
  '/frozen': page('speed = 0'),
  '/old': page('').replace('pauseAt, status', 'status'),
};

describe('live-play exit codes', () => {
  let server: Server;
  let base = '';
  let dir = '';

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'live play '));
    server = createServer((req, res) => {
      const { pathname, search } = new URL(req.url ?? '/', 'http://x');
      // A folder asked for without its slash, as GitHub Pages answers it.
      if (pathname === '/game-v1.2') return void res.writeHead(301, { location: `/game-v1.2/${search}` }).end();
      const html = pathname === '/game-v1.2/' ? page('') : PAGES[pathname];
      res.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(html ?? 'not found');
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((ok) => server.close(ok));
    rmSync(dir, { recursive: true, force: true });
  });

  async function play(...argv: string[]) {
    const child = spawn(process.execPath, [
      resolve('node_modules/tsx/dist/cli.mjs'),
      resolve('scripts/live-play.mts'),
      ...argv,
    ]);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (b) => (stdout += b));
    child.stderr.on('data', (b) => (stderr += b));
    const code = await new Promise<number | null>((ok) => child.on('close', ok));
    return { code, stdout, stderr };
  }

  it('exits 0 at the date, with a building count per day, the council orders and the shots', async () => {
    const run = await play(
      '--url',
      `${base}/ok`,
      '--seed',
      '7',
      '--until',
      'D3',
      '--shots',
      '06:00,16:33,16:34,D3',
      '--out',
      join(dir, 'shots'),
    );
    expect(run.stderr).not.toContain('FAIL');
    const report = JSON.parse(run.stdout);
    expect(report).toMatchObject({ seed: 7, reached: true, errors: [] });
    expect(report.buildings).toEqual([
      { day: 'Y1 M1 D1', buildings: 6 },
      { day: 'Y1 M1 D2', buildings: 4 },
      { day: 'Y1 M1 D3', buildings: 4 },
    ]);
    const steady = { people: 8, firewood: 300, wildAnimals: 3, herd: 2 };
    expect(report.hud).toEqual([
      { day: 'Y1 M1 D1', ...steady, food: 2107 },
      { day: 'Y1 M1 D2', ...steady, food: 2050 },
      { day: 'Y1 M1 D3', ...steady, food: 2050 },
    ]);
    expect(report.council).toEqual([{ date: 'Y1 M1', decision: 'Build a well', reasons: ['water is far'] }]);
    const dates = ['Y1 M1 D1 06:00', 'Y1 M1 D1 16:33', 'Y1 M1 D1 16:34', 'Y1 M1 D3 00:00'];
    expect(report.shots).toEqual(dates.map((date) => ({ asked: date, shown: date, file: expect.any(String) })));
    for (const shot of report.shots) expect(readFileSync(shot.file).subarray(1, 4).toString()).toBe('PNG');
    expect(run.code).toBe(0);
  }, 90_000);

  it('reports the address the server redirected to, and writes the report into a folder it makes', async () => {
    const file = join(dir, 'fresh', 'reports', 'before.json');
    const run = await play(
      '--url',
      `${base}/game-v1.2`,
      '--until',
      'D2',
      '--out',
      join(dir, 'redirected'),
      '--report',
      file,
    );
    expect(run.code).toBe(0);
    expect(JSON.parse(run.stdout).url).toBe(`${base}/game-v1.2/?speed=0`);
    expect(readFileSync(file, 'utf8')).toBe(run.stdout);
  }, 90_000);

  it('exits 1 on a game built before it could pause at a date, and says so', async () => {
    const run = await play('--url', `${base}/old`, '--until', 'D2', '--out', join(dir, 'old'));
    expect(JSON.parse(run.stdout).errors).toEqual([expect.stringContaining('no Hollowmere.pauseAt')]);
    expect(run.code).toBe(1);
  }, 90_000);

  it.each([
    ['/throws', 'the mill fell over'],
    ['/missing', '404'],
  ])(
    'exits 1 when the page has an error (%s), though the date is reached',
    async (path, error) => {
      const run = await play('--url', base + path, '--until', 'D2', '--out', join(dir, 'errors'));
      const report = JSON.parse(run.stdout);
      expect(report.reached).toBe(true);
      expect(report.errors.join('\n')).toContain(error);
      expect(run.code).toBe(1);
    },
    90_000,
  );

  it.each([
    ['is a folder', () => dir],
    ['ends in a slash', () => `${join(dir, 'reports')}/`],
  ])(
    'refuses a --report that %s before playing',
    async (_name, path) => {
      const run = await play(
        '--url',
        `${base}/ok`,
        '--until',
        'D2',
        '--out',
        join(dir, 'unwritable'),
        '--report',
        path(),
      );
      expect(run).toMatchObject({ code: 1, stdout: '' });
      expect(run.stderr).toContain('--report must name a file');
    },
    90_000,
  );

  it('exits 1 when the date is not reached within the cap', async () => {
    const run = await play(
      '--url',
      `${base}/frozen`,
      '--until',
      'D2',
      '--max-minutes',
      '0.05',
      '--out',
      join(dir, 'cap'),
    );
    expect(JSON.parse(run.stdout)).toMatchObject({ reached: false, errors: [], ended: 'Y1 M1 D1 06:00' });
    expect(run.stderr).toContain('not reached');
    expect(run.code).toBe(1);
  }, 90_000);

  it.each([
    ['--shots', ['--until', 'D2', '--shots', '05:00']],
    ['--until', ['--until', '05:00']],
  ])(
    'exits 1 on a %s date before the game opens, saving no frame',
    async (flag, argv) => {
      const out = join(dir, `early${flag}`);
      const run = await play('--url', `${base}/ok`, ...argv, '--out', out);
      const report = JSON.parse(run.stdout);
      expect(report).toMatchObject({
        reached: false,
        shots: [],
        errors: ['Y1 M1 D1 05:00 is before the game opens, at Y1 M1 D1 06:00'],
      });
      expect(readdirSync(out)).toEqual([]);
      expect(run.code).toBe(1);
    },
    90_000,
  );

  it('exits 1 on a page that is not the game', async () => {
    const run = await play(
      '--url',
      `${base}/elsewhere`,
      '--until',
      'D2',
      '--max-minutes',
      '0.05',
      '--out',
      join(dir, 'none'),
    );
    expect(JSON.parse(run.stdout)).toMatchObject({ reached: false, ended: null });
    expect(run.code).toBe(1);
  }, 90_000);

  it('exits 1 on a wrong argument, before any browser', async () => {
    const run = await play('--until', 'tomorrow');
    expect(run).toMatchObject({ code: 1, stdout: '' });
    expect(run.stderr).toContain('not a game date');
  }, 30_000);
});
