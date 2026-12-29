import { describe, it, expect } from 'vitest';
import { Camera } from '../../src/renderer/camera.js';
import { ObserverUI } from '../../src/ui/observer.js';
import { activatesEntry, chronicleHtml } from '../../src/ui/chronicle.js';
import {
  CHRONICLE_CATEGORIES,
  type ChronicleFilter,
  type SimBindings,
  type VillagerDetail,
} from '../../src/ui/types.js';
import type { VillagerRecord } from '../../src/sim/genealogy.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

const DAY = TICKS_PER_DAY;

function rec(id: number, name: string, extra: Partial<VillagerRecord> = {}): VillagerRecord {
  return {
    id,
    name,
    sex: 'female',
    ageDays: 9000,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    dead: false,
    causeOfDeath: null,
    ageAtDeath: null,
    bornTick: -9000 * DAY,
    deathTick: null,
    ...extra,
  };
}

/** A small town with exactly one event of each category, each at a known place. */
function town(): SimBindings {
  const people = [
    rec(0, 'Alda', { spouse: 1, children: [2] }),
    rec(1, 'Bram', { sex: 'male', spouse: 0, children: [2] }),
    rec(2, 'Cora', { mother: 0, father: 1, ageDays: 40, bornTick: 100 * DAY }),
    rec(3, 'Dunn', {
      dead: true,
      causeOfDeath: 'cold',
      ageAtDeath: 61,
      ageDays: 22_000,
      bornTick: -21_900 * DAY,
      deathTick: 100 * DAY,
    }),
  ];
  const positions: Record<number, { x: number; y: number }> = {
    0: { x: 40, y: 41 },
    1: { x: 42, y: 43 },
    2: { x: 44, y: 45 },
    3: { x: 46, y: 47 },
  };
  return {
    villagers: () => people,
    villager: (id: number) => people.find((p) => p.id === id),
    villagerPosition: (id: number) => positions[id] ?? null,
    buildings: () => [{ id: 0, typeId: 'woodenHouse', x: 70, y: 71 }],
    building: (id: number) => (id === 0 ? { id: 0, typeId: 'woodenHouse', x: 70, y: 71 } : undefined),
    chronicle: () => [
      {
        tick: 30 * DAY,
        year: 0,
        month: 1,
        decision: 'Council orders a woodenHouse',
        type: 'project',
        projectId: 'woodenHouse',
        reasons: ['housing 12/10'],
      },
    ],
    townEvents: () => [
      {
        tick: 20 * DAY,
        kind: 'camp',
        text: 'A tent is struck: 1 person moves into a house',
        subject: null,
        x: 50,
        y: 51,
      },
      { tick: 50 * DAY, kind: 'marriage', text: 'Alda and Bram are married', subject: 0, x: null, y: null },
      { tick: 200 * DAY, kind: 'disaster', text: 'Fire at the storehouse', subject: null, x: 90, y: 91 },
      { tick: 220 * DAY, kind: 'trade', text: 'Trader Osric of Thornby barters', subject: null, x: 60, y: 61 },
    ],
    disasterEvents: () => [],
    yearlyRecords: () => [
      // 1-based, as the sim writes them (year: completedYears + 1).
      { year: 1, population: 10, births: 1, deaths: 0, food: 0, deathsByCause: {} },
      { year: 2, population: 14, births: 3, deaths: 1, food: 0, deathsByCause: {} },
    ],
    tile: () => undefined,
    animal: () => undefined,
    treeAt: () => undefined,
  } as unknown as SimBindings;
}

describe('chronicle: disaster duplicates', () => {
  it('lists a disaster once when both feeds carry it', () => {
    const sim = {
      ...town(),
      disasterEvents: () => [{ tick: 200 * DAY, type: 'fire', description: 'Fire at the storehouse', x: 90, y: 91 }],
    } as unknown as SimBindings;
    const ui = new ObserverUI(sim);
    ui.setChronicleFilter('disasters');
    expect(ui.chronicleEntries().map((e) => e.decision)).toEqual(['Fire at the storehouse']);
  });

  // The worker keeps natural disasters (townEvents) and the debug menu's
  // (disasterEvents) in separate logs; a debug fire must still be chronicled.
  it('lists a debug-menu disaster that only the debug feed carries', () => {
    const sim = {
      ...town(),
      disasterEvents: () => [
        { tick: 300 * DAY, type: 'storm', description: 'Disaster: storm triggered', foodLost: 0, populationLost: 0 },
      ],
    } as unknown as SimBindings;
    const ui = new ObserverUI(sim);
    ui.setChronicleFilter('disasters');
    expect(ui.chronicleEntries().map((e) => e.decision)).toEqual([
      'Disaster: storm triggered',
      'Fire at the storehouse',
    ]);
  });
});

describe('chronicle: where a council order leads', () => {
  const houses = [
    { id: 0, typeId: 'stoneHouse', x: 70, y: 71 },
    { id: 1, typeId: 'woodenHouse', x: 80, y: 81 },
    { id: 2, typeId: 'stoneHouse', x: 90, y: 91 },
  ];
  const placeOf = (order: { projectId: string; site?: { x: number; y: number } }) => {
    const sim = {
      ...town(),
      buildings: () => houses,
      chronicle: () => [
        { tick: DAY, year: 0, month: 0, decision: 'Council orders it', type: 'project', reasons: [], ...order },
      ],
    } as unknown as SimBindings;
    const ui = new ObserverUI(sim);
    ui.setChronicleFilter('council');
    const [{ subject, x, y }] = ui.chronicleEntries();
    return { id: subject?.id ?? null, x, y };
  };

  it('to the building on its own site, not the newest of its kind', () => {
    expect(placeOf({ projectId: 'rebuild-stoneHouse', site: { x: 70, y: 71 } })).toEqual({ id: 0, x: 70, y: 71 });
    expect(placeOf({ projectId: 'build-house', site: { x: 80, y: 81 } })).toEqual({ id: 1, x: 80, y: 81 });
  });

  it('to the bare tile when nothing stands there any more', () => {
    expect(placeOf({ projectId: 'demolish', site: { x: 5, y: 6 } })).toEqual({ id: null, x: 5, y: 6 });
  });

  it('to the newest of its kind when the save kept no site', () => {
    expect(placeOf({ projectId: 'rebuild-stoneHouse' })).toEqual({ id: 2, x: 90, y: 91 });
  });
});

describe('chronicle: where an election leads', () => {
  const elected = (villagerId: number) => {
    const election = { tick: DAY, year: 0, month: 0, decision: 'The town elects', type: 'election', reasons: ['why'] };
    const sim = { ...town(), chronicle: () => [{ ...election, villagerId }] } as unknown as SimBindings;
    const ui = new ObserverUI(sim);
    ui.setChronicleFilter('council');
    const [{ subject, x, y, reasons }] = ui.chronicleEntries();
    return { subject, x, y, reasons };
  };

  it('to the elder first elected, where they are now', () => {
    expect(elected(1)).toEqual({ subject: { kind: 'villager', id: 1 }, x: 42, y: 43, reasons: ['why'] });
  });

  it('to the elder alone when they are on the map no more', () => {
    expect(elected(77)).toEqual({ subject: { kind: 'villager', id: 77 }, x: null, y: null, reasons: ['why'] });
  });
});

describe('chronicle: death dates', () => {
  // A founder, as the genealogy makes them: bornTick 0 (arrived with the cart)
  // and ageDays their adult age. Deriving the death tick from bornTick + ageDays
  // put 'Gareth dies' ~39 years in the future (24-final.md bug 1).
  const now = 135 * DAY;
  const gareth = rec(4, 'Gareth', {
    sex: 'male',
    bornTick: 0,
    ageDays: 14_000,
    dead: true,
    causeOfDeath: 'starvation',
    ageAtDeath: 38.8,
    deathTick: 120 * DAY,
  });
  /** town() as it stands at day 135: the day-200 fire and the year-1 record have not happened yet. */
  function withGareth(): SimBindings {
    const base = town();
    const people = [...base.villagers(), gareth];
    return {
      ...base,
      villagers: () => people,
      villager: (id: number) => people.find((p) => p.id === id),
      townEvents: () => base.townEvents!().filter((e) => e.tick <= now),
      yearlyRecords: () => [],
    } as unknown as SimBindings;
  }

  it('dates a founder death on the tick the sim recorded', () => {
    const ui = new ObserverUI(withGareth());
    ui.setChronicleFilter('deaths');
    const entry = ui.chronicleEntries().find((e) => e.decision.startsWith('Gareth dies'));
    expect(entry?.tick).toBe(120 * DAY);
  });

  it('a founder death from an old save (no deathTick) is not dated in the future', () => {
    const legacy = { ...gareth, deathTick: null };
    const base = town();
    const sim = { ...base, villagers: () => [...base.villagers(), legacy] } as unknown as SimBindings;
    const ui = new ObserverUI(sim);
    ui.setChronicleFilter('deaths');
    const entry = ui.chronicleEntries().find((e) => e.decision.startsWith('Gareth dies'));
    expect(entry).toBeDefined();
    expect(entry!.tick).toBeLessThanOrEqual(now);
  });

  it('at day 135 no chronicle entry is dated after day 135', () => {
    const ui = new ObserverUI(withGareth());
    for (const e of ui.chronicleEntries()) expect(e.tick).toBeLessThanOrEqual(now);
  });

  it("the inspector's life history dates the death on the recorded tick", () => {
    const ui = new ObserverUI(withGareth());
    ui.selectVillager(4);
    const detail = ui.inspector().detail as VillagerDetail;
    expect(detail.lifeHistory.at(-1)).toEqual({ tick: 120 * DAY, event: 'Died (starvation)' });
  });
});

describe('a villager who left the town', () => {
  it('is said to have left, not to have died', () => {
    const base = town();
    const gone = rec(4, 'Edda', { dead: true, causeOfDeath: 'left', ageAtDeath: 30, deathTick: 120 * DAY });
    const people = [...base.villagers(), gone];
    const ui = new ObserverUI({ ...base, villagers: () => people, villager: (id: number) => people[id] });
    expect(ui.chronicleEntries().map((e) => e.decision)).toContain('Edda leaves the town aged 30');
    ui.selectVillager(4);
    const detail = ui.inspector().detail as VillagerDetail;
    expect(detail.lifeHistory.at(-1)).toEqual({ tick: 120 * DAY, event: 'Left the town' });
  });
});

describe('chronicle: filters', () => {
  it('"all" lists every category, newest first', () => {
    const ui = new ObserverUI(town());
    const entries = ui.chronicleEntries();
    expect(new Set(entries.map((e) => e.category))).toEqual(new Set(CHRONICLE_CATEGORIES));
    for (let i = 1; i < entries.length; i++) expect(entries[i - 1].tick).toBeGreaterThanOrEqual(entries[i].tick);
  });

  const expected: Record<Exclude<ChronicleFilter, 'all'>, string> = {
    births: 'Cora is born to Alda',
    deaths: 'Dunn dies (cold) aged 61',
    marriages: 'Alda and Bram are married',
    council: 'Council orders a woodenHouse',
    camp: 'A tent is struck: 1 person moves into a house',
    trade: 'Trader Osric of Thornby barters',
    disasters: 'Fire at the storehouse',
    records: 'Year 2: record population of 14',
  };
  for (const category of CHRONICLE_CATEGORIES) {
    it(`"${category}" shows only ${category}`, () => {
      const ui = new ObserverUI(town());
      ui.setChronicleFilter(category);
      const entries = ui.chronicleEntries();
      expect(entries.length).toBeGreaterThan(0);
      expect(entries.every((e) => e.category === category)).toBe(true);
      expect(entries.map((e) => e.decision)).toContain(expected[category]);
    });
  }

  it('rejects an unknown filter', () => {
    const ui = new ObserverUI(town());
    expect(() => ui.setChronicleFilter('weather' as never)).toThrow(RangeError);
    expect(ui.getChronicleFilter()).toBe('all');
  });

  it('renders a button per filter and an entry row per event', () => {
    const ui = new ObserverUI(town());
    ui.setChronicleFilter('deaths');
    const html = chronicleHtml(ui.getChronicleFilter(), ui.chronicleEntries());
    expect(html).toContain('data-chronicle-filter="deaths" aria-pressed="true"');
    expect(html).toContain('data-chronicle-filter="births" aria-pressed="false"');
    expect(html).toContain('data-category="deaths"');
    expect(html).not.toContain('data-category="births"');
  });
});

describe('chronicle: deferrals stay one line', () => {
  // Y1 M1 opened on a 'Defer woodcutter, mill, dairy, …' entry whose seven
  // reasons filled the panel and pushed the council's orders out of view.
  const deferReasons = [
    'woodcutter costs 5 budget, only 0 remains',
    'mill costs 7 budget, only 0 remains',
    'dairy costs 6 budget, only 0 remains',
  ];
  const sim = (): SimBindings =>
    ({
      ...town(),
      chronicle: () => [
        {
          tick: 30 * DAY,
          year: 0,
          month: 1,
          decision: 'Council orders a woodenHouse',
          type: 'project',
          projectId: 'woodenHouse',
          reasons: ['housing 12/10'],
        },
        {
          tick: 30 * DAY,
          year: 0,
          month: 1,
          decision: 'Defer woodcutter, mill, dairy: planning budget spent for now',
          type: 'deferral',
          reasons: deferReasons,
        },
      ],
    }) as unknown as SimBindings;

  function rows(): string[] {
    const ui = new ObserverUI(sim());
    ui.setChronicleFilter('council');
    return chronicleHtml('council', ui.chronicleEntries()).split('<div class="chronicle-entry"').slice(1);
  }

  it('folds a deferral\'s reasons behind a "why" toggle', () => {
    const defer = rows().find((r) => r.includes('Defer woodcutter'))!;
    expect(defer).toMatch(/<details class="chronicle-why"><summary>why \(3\)<\/summary>/);
    for (const reason of deferReasons) expect(defer.indexOf(reason)).toBeGreaterThan(defer.indexOf('<details'));
  });

  it("still prints an order's reasons in full", () => {
    const order = rows().find((r) => r.includes('Council orders a woodenHouse'))!;
    expect(order).toContain('<div class="chronicle-reason">housing 12/10</div>');
    expect(order).not.toContain('<details');
  });
});

describe('chronicle: click-to-jump', () => {
  function jumpTo(category: Exclude<ChronicleFilter, 'all'>): { ui: ObserverUI; camera: Camera } {
    const camera = new Camera(960, 640);
    camera.focus(0, 0);
    const ui = new ObserverUI(town(), camera);
    ui.setChronicleFilter(category);
    ui.jumpToEntry(ui.chronicleEntries()[0]);
    return { ui, camera };
  }

  it('a birth moves the camera to the baby and selects her', () => {
    const { ui, camera } = jumpTo('births');
    expect(camera.state.x).toBe(44);
    expect(camera.state.y).toBe(45);
    expect(ui.getSelected()).toMatchObject({ kind: 'villager', id: 2 });
    expect(ui.getFocusTick()).toBe(100 * DAY);
  });

  it('a death selects the deceased at their last place', () => {
    const { ui, camera } = jumpTo('deaths');
    expect([camera.state.x, camera.state.y]).toEqual([46, 47]);
    expect(ui.getSelected()).toMatchObject({ kind: 'villager', id: 3 });
  });

  it('a marriage selects the first spouse', () => {
    const { ui, camera } = jumpTo('marriages');
    expect([camera.state.x, camera.state.y]).toEqual([40, 41]);
    expect(ui.getSelected()).toMatchObject({ kind: 'villager', id: 0 });
  });

  it('a council decision selects the building it ordered', () => {
    const { ui, camera } = jumpTo('council');
    expect([camera.state.x, camera.state.y]).toEqual([70, 71]);
    expect(ui.getSelected()).toMatchObject({ kind: 'building', id: 0 });
  });

  it('a disaster moves the camera to the tile it struck and selects it', () => {
    const { ui, camera } = jumpTo('disasters');
    expect([camera.state.x, camera.state.y]).toEqual([90, 91]);
    expect(ui.getSelected()).toMatchObject({ kind: 'tile', x: 90, y: 91 });
  });

  it('a record has no place: the camera stays and only the focus tick moves', () => {
    const { ui, camera } = jumpTo('records');
    expect([camera.state.x, camera.state.y]).toEqual([0, 0]);
    expect(ui.getFocusTick()).toBe(2 * 518_400 - 1);
  });

  // The canvas reports the marked selection as data-selection-marker
  // ("villager:2", "tile:90,91"); each row names the same target as
  // data-jump, so a live check can click a row and compare the two.
  it.each([
    ['births', 'villager:2'],
    ['deaths', 'villager:3'],
    ['marriages', 'villager:0'],
    ['council', 'building:0'],
    ['camp', 'tile:50,51'],
    ['disasters', 'tile:90,91'],
  ] as const)('a %s row names what a click selects (data-jump="%s")', (category, target) => {
    const ui = new ObserverUI(town());
    ui.setChronicleFilter(category);
    const html = chronicleHtml(category, ui.chronicleEntries());
    expect(html).toContain(`data-jump="${target}"`);
    ui.jumpToEntry(ui.chronicleEntries()[0]);
    const s = ui.getSelected();
    expect(`${s.kind}:${s.id ?? `${s.x},${s.y}`}`).toBe(target);
  });

  it('a row about someone who is not on the map names no place there, but still selects them', () => {
    const ui = new ObserverUI({ ...town(), villagerPosition: () => null });
    ui.setChronicleFilter('births');
    expect(chronicleHtml('births', ui.chronicleEntries())).not.toContain('data-jump');
    ui.jumpToEntry(ui.chronicleEntries()[0]);
    expect(ui.getSelected()).toMatchObject({ kind: 'villager', id: 2 });
  });

  it('a record row has no jump target', () => {
    const ui = new ObserverUI(town());
    ui.setChronicleFilter('records');
    expect(chronicleHtml('records', ui.chronicleEntries())).not.toContain('data-jump');
  });
});

describe('chronicle: keyboard', () => {
  const row = { hasAttribute: (name: string) => name === 'data-entry' };
  const summary = { hasAttribute: () => false };

  it('opens a focused row with Enter or Space', () => {
    expect(activatesEntry({ key: 'Enter', repeat: false, target: row })).toBe(true);
    expect(activatesEntry({ key: ' ', repeat: false, target: row })).toBe(true);
  });

  it('leaves other keys, a held key and the "why" toggle inside a row alone', () => {
    expect(activatesEntry({ key: 'Tab', repeat: false, target: row })).toBe(false);
    expect(activatesEntry({ key: 'Enter', repeat: true, target: row })).toBe(false);
    expect(activatesEntry({ key: 'Enter', repeat: false, target: summary })).toBe(false);
  });
});
