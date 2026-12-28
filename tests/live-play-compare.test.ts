/**
 * scripts/live-play-compare.mts: what differs between the reports of two
 * live-play runs. The comparison is checked on reports in memory; the exit
 * codes and the files on the real script.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { compareReports, orderedProject } from '../scripts/live-play-compare.mjs';
import type { CouncilEntry, PlayReport } from '../scripts/live-play.mjs';

const order = (date: string, text: string): CouncilEntry => ({
  date,
  decision: `Council orders ${text}`,
  reasons: ['why'],
});
const totals = (day: string, over: object = {}) => ({
  day,
  people: 8,
  food: 2000,
  firewood: 300,
  wildAnimals: 414,
  herd: 3,
  ...over,
});

function report(over: Partial<PlayReport> = {}): PlayReport {
  return {
    url: 'https://pages.example/game/?speed=0&seed=42',
    seed: 42,
    speed: 100,
    until: 'Y1 M2 D6 00:00',
    reached: true,
    ended: 'Y1 M2 D6 00:00',
    errors: [],
    buildings: [
      { day: 'Y1 M1 D1', buildings: 6 },
      { day: 'Y1 M1 D2', buildings: 4 },
    ],
    hud: [totals('Y1 M1 D1'), totals('Y1 M1 D2')],
    council: [
      order('Y1 M2', 'well: water at hand at 3,4'),
      order('Y1 M1', 'build-house: the camp needs shelter first at 124,128'),
    ],
    shots: [],
    ...over,
  };
}

/** The lines under the heading that starts with `title`, columns one space apart. */
function section(lines: readonly string[], title: string): string[] {
  const from = lines.findIndex((l) => l.startsWith(title));
  expect(from, `no "${title}" in:\n${lines.join('\n')}`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(from + 1);
  const end = rest.findIndex((l) => !l.startsWith(' '));
  return (end < 0 ? rest : rest.slice(0, end)).map((l) => l.trim().replace(/ {2,}/g, ' '));
}

describe('the project of a council order', () => {
  it.each([
    ['Council orders build-house: housing at 100% occupancy at 124,128', 'build-house'],
    [
      'Council orders bakery: bread forecast shortfall, needs mill first — 12 kg stock vs 30 kg/month consumption',
      'bakery',
    ],
    ['Council orders a cellar: food is spoiling at 9,9', 'cellar'],
    ['Council orders a stone house in place of the wooden one at 5,6', 'stone house in place of the wooden one'],
    ['Council orders repair of house at 5,6', 'repair of house'],
    ['Council orders demolish at 5,6', 'demolish'],
  ])('%s', (decision, project) => {
    expect(orderedProject(decision)).toBe(project);
  });

  it.each(['Defer well, mill: planning budget spent for now', 'Accept 3 migrant(s)'])(
    'is none for "%s"',
    (decision) => {
      expect(orderedProject(decision)).toBeNull();
    },
  );
});

describe('comparing two live-play reports', () => {
  it('finds nothing between two runs of the same game', () => {
    const { lines, failures } = compareReports(report(), report());
    expect(failures).toEqual([]);
    expect(section(lines, 'page errors')).toEqual(['same (0)']);
    expect(section(lines, 'buildings and HUD totals')).toEqual(['days that differ: 0 of 2']);
    expect(section(lines, 'council orders')).toEqual(['same (2)']);
  });

  it('shows each day that differs, with the figures that changed as before -> after', () => {
    const after = report({
      buildings: [
        { day: 'Y1 M1 D1', buildings: 6 },
        { day: 'Y1 M1 D2', buildings: 5 },
      ],
      hud: [totals('Y1 M1 D1'), totals('Y1 M1 D2', { food: 1900, herd: null })],
    });
    expect(section(compareReports(report(), after).lines, 'buildings and HUD totals')).toEqual([
      'days that differ: 1 of 2',
      'day buildings people food firewood wildAnimals herd',
      'Y1 M1 D2 4 -> 5 8 2000 -> 1900 300 414 3 -> none',
    ]);
  });

  it('compares only the days both runs saw, and says how many it left out', () => {
    const after = report({
      buildings: [
        { day: 'Y1 M1 D2', buildings: 4 },
        { day: 'Y1 M1 D3', buildings: 9 },
      ],
      hud: [totals('Y1 M1 D2'), totals('Y1 M1 D3')],
    });
    expect(section(compareReports(report(), after).lines, 'buildings and HUD totals')).toEqual([
      'days that differ: 0 of 1',
      'not compared: days in one report only (before 1, after 1)',
    ]);
  });

  it('compares the buildings with a report from before HUD totals were recorded', () => {
    const { hud: _, ...old } = report({
      buildings: [
        { day: 'Y1 M1 D1', buildings: 6 },
        { day: 'Y1 M1 D2', buildings: 3 },
      ],
    });
    expect(section(compareReports(old, report()).lines, 'buildings and HUD totals')).toEqual([
      'days that differ: 1 of 2',
      'day buildings',
      'Y1 M1 D2 3 -> 4',
      'not compared: HUD totals, which a report made by an older live-play lacks',
    ]);
  });

  it('lists orders made in one run only, by date and project, newest first', () => {
    const after = report({
      council: [
        order('Y1 M2', 'mill: bread'),
        order('Y1 M2', 'well: other words at 7,7'),
        order('Y1 M1', 'build-hunterLodge: food'),
      ],
    });
    expect(section(compareReports(report(), after).lines, 'council orders')).toEqual([
      'differ: 3 (before 2, after 3)',
      '+ Y1 M2 mill',
      '- Y1 M1 build-house',
      '+ Y1 M1 build-hunterLodge',
    ]);
  });

  it('sees one order more of the same project, and two orders swapped', () => {
    const house = order('Y1 M1', 'build-house: x');
    const well = order('Y1 M1', 'well: x');
    const diff = (a: CouncilEntry[], b: CouncilEntry[]) =>
      section(compareReports(report({ council: a }), report({ council: b })).lines, 'council orders');
    expect(diff([house], [house, house])).toEqual(['differ: 1 (before 1, after 2)', '+ Y1 M1 build-house']);
    expect(diff([house, well], [well, house])[0]).toBe('differ: 2 (before 2, after 2)');
  });

  it('leaves deferrals and migrants out of the orders', () => {
    const council = [
      { date: 'Y1 M2', decision: 'Defer mill: planning budget spent for now', reasons: [] },
      ...report().council,
    ];
    expect(section(compareReports(report(), report({ council })).lines, 'council orders')).toEqual(['same (2)']);
  });

  it('compares only the months both runs played to the end when they end apart, as orders carry no day', () => {
    const longer = report({
      until: 'Y1 M3 D1 00:00',
      ended: 'Y1 M3 D1 00:00',
      council: [order('Y1 M2', 'mill: x'), ...report().council],
    });
    expect(section(compareReports(report(), longer).lines, 'council orders')).toEqual([
      'same (1)',
      'not compared: orders from Y1 M2 on, as the runs end on different dates',
    ]);
  });

  it('fails on a page error only the later run has, whatever address the game was served from', () => {
    const before = report({
      errors: [
        '404 https://pages.example/game/a.png',
        'uncaught: Error: old\n    at https://pages.example/game/index-1.js:1:2',
      ],
    });
    const after = report({
      url: 'http://localhost:4173/?speed=0',
      errors: ['404 http://localhost:4173/a.png', 'uncaught: Error: new\n    at x'],
    });
    const { lines, failures } = compareReports(before, after);
    expect(section(lines, 'page errors')).toEqual([
      'differ: 2 (before 2, after 2)',
      '- uncaught: Error: old',
      '+ uncaught: Error: new',
    ]);
    expect(failures).toEqual(['new page errors: 1']);
    expect(compareReports(after, report()).failures).toEqual([]);
  });

  it('takes the same errors in another order as the same', () => {
    expect(
      compareReports(report({ errors: ['404 /a', '404 /b'] }), report({ errors: ['404 /b', '404 /a'] })).failures,
    ).toEqual([]);
  });

  it('fails when the later run did not reach its date', () => {
    expect(compareReports(report(), report({ reached: false, ended: 'Y1 M1 D9 00:00' })).failures).toEqual([
      'after did not reach Y1 M2 D6 00:00; it ended at Y1 M1 D9 00:00',
    ]);
  });

  it('fails, and still compares the errors, when the later run never showed the town', () => {
    const { lines, failures } = compareReports(
      report(),
      report({
        seed: null,
        reached: false,
        ended: null,
        errors: ['404 /index.js'],
        buildings: [],
        hud: [],
        council: [],
      }),
    );
    expect(section(lines, 'page errors')).toContain('+ 404 /index.js');
    expect(failures).toEqual([
      'new page errors: 1',
      'after did not reach Y1 M2 D6 00:00; it ended at the loading screen',
    ]);
  });

  it('refuses runs of two different worlds', () => {
    expect(() => compareReports(report(), report({ seed: 7 }))).toThrow('seed 42 before, seed 7 after');
  });
});

describe('live-play-compare on files', () => {
  let dir = '';
  beforeAll(() => void (dir = mkdtempSync(join(tmpdir(), 'live compare '))));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function compare(...argv: string[]) {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [resolve('node_modules/tsx/dist/cli.mjs'), resolve('scripts/live-play-compare.mts'), ...argv],
      { encoding: 'utf8' },
    );
    return { code: status, stdout, stderr };
  }
  function file(name: string, content: string | Buffer): string {
    writeFileSync(join(dir, name), content);
    return join(dir, name);
  }

  it('exits 0 on differences that are no fault, and 1 on a new page error', () => {
    const before = file('before.json', JSON.stringify(report()));
    const grown = compare(
      before,
      file('grown.json', JSON.stringify(report({ hud: [totals('Y1 M1 D1', { people: 9 }), totals('Y1 M1 D2')] }))),
    );
    expect(grown.stdout).toContain('8 -> 9');
    expect(grown).toMatchObject({ code: 0, stderr: '' });
    const broken = compare(before, file('broken.json', JSON.stringify(report({ errors: ['404 /x'] }))));
    expect(broken.stderr).toContain('FAIL new page errors: 1');
    expect(broken.code).toBe(1);
  }, 60_000);

  it('reads the UTF-16 file a PowerShell > writes', () => {
    const utf16 = file('utf16.json', Buffer.from(`\ufeff${JSON.stringify(report())}`, 'utf16le'));
    expect(compare(utf16, utf16)).toMatchObject({ code: 0, stderr: '' });
  }, 60_000);

  const banner = '> hollowmere@0.1.0 live-play\n{}';
  it.each<[string, () => string[], string]>([
    ['one file', () => ['a.json'], 'two reports'],
    ['a missing file', () => [join(dir, 'gone.json'), join(dir, 'gone.json')], 'gone.json'],
    [
      "npm's banner before the JSON",
      () => [file('banner.json', banner), join(dir, 'banner.json')],
      'banner.json is not a live-play report',
    ],
    [
      'some other JSON',
      () => [file('other.json', '{"errors":[]}'), join(dir, 'other.json')],
      'other.json is not a live-play report',
    ],
  ])(
    'exits 1 on %s',
    (_name, argv, message) => {
      const run = compare(...argv());
      expect(run).toMatchObject({ code: 1, stdout: '' });
      expect(run.stderr).toContain(message);
    },
    60_000,
  );
});
