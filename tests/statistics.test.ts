import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import type { SimBindings } from '../src/ui/types.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';
import type { DeathCause } from '../src/sim/needs.js';
import type { SettlementRecord } from '../src/sim/settlement.js';
import {
  renderStatisticsShell,
  gatherAll,
} from '../src/ui/statistics.js';
import { ObserverUI } from '../src/ui/observer.js';
import { Camera } from '../src/renderer/camera.js';
type Attrs = Record<string, string>;

function parseHTML(html: string): MiniElement[] {
  const roots: MiniElement[] = [];
  const stack: MiniElement[] = [];
  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    if (open === -1) {
      const text = html.slice(i);
      if (text.trim()) {
        const t = makeText(text);
        if (stack.length) stack[stack.length - 1].children.push(t);
        else roots.push(t);
      }
      break;
    }
    if (open > i) {
      const text = html.slice(i, open);
      if (text.trim()) {
        const t = makeText(text);
        if (stack.length) stack[stack.length - 1].children.push(t);
        else roots.push(t);
      }
    }
    const close = html.indexOf('>', open);
    if (close === -1) break;
    const tagContent = html.slice(open + 1, close);
    const isClose = tagContent.startsWith('/');
    if (isClose) {
      const name = tagContent.slice(1).trim().split(/\s/)[0];
      if (stack.length && stack[stack.length - 1].tag === name) {
        stack.pop();
      }
      i = close + 1;
      continue;
    }
    const parts = tagContent.trim().split(/\s+/);
    const tag = parts[0];
    const el = makeMini(tag);
    if (stack.length) {
      stack[stack.length - 1].children.push(el);
      el.parent = stack[stack.length - 1];
    } else {
      roots.push(el);
    }
    stack.push(el);
    i = close + 1;
  }
  return roots;
}

function makeText(text: string): MiniElement {
  return {
    tag: '#text',
    attrs: {},
    children: [],
    parent: null,
    get innerHTML() {
      return '';
    },
    set innerHTML(_) {},
    get textContent() {
      return text;
    },
    set textContent(_) {},
    setAttribute: () => undefined,
    getAttribute: () => null,
    appendChild: () => {
      throw new Error('text nodes cannot have children');
    },
    removeChild: () => undefined,
    querySelector: () => null,
    get className() {
      return '';
    },
    set className(_) {},
    get id() {
      return '';
    },
    set id(_) {},
    get parentElement() {
      return null;
    },
  } as unknown as MiniElement;
}

type MiniElement = {
  tag: string;
  attrs: Attrs;
  children: MiniElement[];
  parent: MiniElement | null;
  innerHTML: string;
  textContent: string;
  setAttribute: (name: string, value: string) => void;
  getAttribute: (name: string) => string | null;
  appendChild: (child: MiniElement) => MiniElement;
  removeChild: (child: MiniElement) => void;
  querySelector: (selector: string) => MiniElement | null;
  get className(): string;
  set className(value: string);
  get id(): string;
  set id(value: string);
  get parentElement(): MiniElement | null;
};

function makeMini(tag: string, attrs: Attrs = {}): MiniElement {
  let inner = '';
  const children: MiniElement[] = [];
  const el: MiniElement = {
    tag,
    attrs,
    children,
    parent: null,
    get innerHTML() {
      return inner;
    },
    set innerHTML(value: string) {
      inner = value;
      children.length = 0;
      for (const child of parseHTML(value)) {
        children.push(child);
        child.parent = el;
      }
    },
    get textContent() {
      let out = '';
      for (const c of children) {
        out += c.textContent;
      }
      return out;
    },
    set textContent(_) {},
    setAttribute: (name, value) => {
      attrs[name] = value;
    },
    getAttribute: (name) => attrs[name] ?? null,
    appendChild: (child: MiniElement): MiniElement => {
      children.push(child);
      child.parent = el;
      return child;
    },
    removeChild: (child: MiniElement) => {
      const i = children.indexOf(child);
      if (i >= 0) {
        children.splice(i, 1);
        child.parent = null;
      }
    },
    querySelector: (selector: string): MiniElement | null => {
      if (el.id && selector === '#' + el.id) return el;
      for (const c of children) {
        const found = c.querySelector(selector);
        if (found) return found;
      }
      return null;
    },
    get className() {
      return attrs['class'] ?? '';
    },
    set className(value: string) {
      attrs['class'] = value;
    },
    get id() {
      return attrs['id'] ?? '';
    },
    set id(value: string) {
      attrs['id'] = value;
    },
    get parentElement() {
      return this.parent;
    },
  };
  return el;
}

const elements = new Map<string, MiniElement>();
const app = makeMini('div');
app.id = 'app';
for (const id of [
  'inspector',
  'chronicle',
  'overlays',
  'controls',
  'statistics',
]) {
  const el = makeMini('div');
  el.id = id;
  el.className = 'shell ' + id;
  elements.set(id, el);
}
const dom = {
  createElement: (tag: string) => makeMini(tag),
  getElementById: (id: string): MiniElement | null => {
    const found = elements.get(id);
    if (found) return found;
    const roots: MiniElement[] = [
      dom.body as unknown as MiniElement,
      dom.documentElement as unknown as MiniElement,
      ...elements.values(),
    ];
    const stack: MiniElement[] = [...roots];
    const seen = new Set<MiniElement>();
    while (stack.length) {
      const node = stack.pop()!;
      if (seen.has(node)) continue;
      seen.add(node);
      if (node.id === id) return node;
      stack.unshift(...node.children);
    }
    return null;
  },
  body: makeMini('body'),
  documentElement: makeMini('html'),
} as unknown as Document;

Object.defineProperty(globalThis, 'document', {
  value: dom,
  writable: true,
  configurable: true,
});

// ---- fake SimBindings -----------------------------------------------------

function makeVillager(overrides: Partial<{
  id: number;
  name: string;
  sex: 'male' | 'female';
  ageDays: number;
  dead: boolean;
}> = {}): VillagerRecord {
  return {
    id: overrides.id ?? 1,
    name: overrides.name ?? 'Alda',
    sex: overrides.sex ?? 'female',
    ageDays: overrides.ageDays ?? 360 * 20,
    mother: null,
    father: null,
    spouse: null,
    children: [],
    dead: overrides.dead ?? false,
    causeOfDeath: null,
    ageAtDeath: null,
    bornTick: 0,
  };
}

function noDeaths(): Record<DeathCause, number> {
  return {
    starvation: 0, cold: 0, thirst: 0, health: 0, oldAge: 0, infant: 0,
    fire: 0, disease: 0, famine: 0, storm: 0, flood: 0, wolf: 0,
    blight: 0, livestock: 0, accident: 0, other: 0,
  };
}

function bindings(overrides: {
  yearlyRecords?: SettlementRecord[];
  villagers?: VillagerRecord[];
  deathsByCause?: Record<DeathCause, number>;
  temperature?: number;
  season?: number;
  dayOfYear?: number;
  animalPop?: number[];
  fishStock?: number[];
} = {}): SimBindings {
  return {
    init: () => ({ ticksPerYear: 518_400 }),
    tick: () => 0,
    getState: () => ({ tickCount: 0, food: 100, genealogy: [] }),
    world: () => {
      throw new Error('world: not used by statistics tests');
    },
    villagers: () => (overrides.villagers ?? []),
    villager: () => undefined,
    villagerPosition: () => null,
    tile: () => undefined,
    ecologyState: () => ({
      dayOfYear: 0,
      year: 0,
      treeStage: [],
      animalPop: overrides.animalPop ?? [10, 5, 3, 2],
      fishStock: overrides.fishStock ?? [0.5, 0.8],
      waterTileIndices: [0, 1],
      rng: [1, 2, 3, 4],
      records: [],
    }),
    climateSnapshot: () => ({
      dayOfYear: overrides.dayOfYear ?? 100,
      month: 2,
      dayOfMonth: 10,
      season: overrides.season ?? 1,
      year: 1,
      temperature: overrides.temperature ?? 12,
      dayLengthFraction: 0.6,
      daylightTicks: 864,
      precipitation: 0,
      snowCover: 0,
      growingDegreeDays: 500,
      frostDates: { lastFrost: null, firstFrost: null },
    }),
    chronicle: () => [],
    disasterEvents: () => [],
    yearlyRecords: () => (overrides.yearlyRecords ?? []),
    getDeathsByCause: () =>
      overrides.deathsByCause ?? {
        starvation: 0,
        cold: 0,
        thirst: 0,
        health: 0,
        oldAge: 0,
        infant: 0,
        fire: 0,
        disease: 0,
        famine: 0,
        storm: 0,
        flood: 0,
        wolf: 0,
        blight: 0,
        livestock: 0,
        accident: 0,
        other: 0,
      },
    triggerDisaster: () => ({
      type: 'fire',
      tick: 0,
      description: '',
      foodLost: 0,
      populationLost: 0,
    }),
    save: async () => new Uint8Array(0),
    load: async () => {},
  } as unknown as SimBindings;
}

describe('Statistics panel: chart data gathering', () => {
  it('returns population line chart from yearlyRecords', () => {
    const sim = bindings({
      yearlyRecords: [
        { year: 0, population: 8, births: 2, deaths: 0, food: 500, deathsByCause: noDeaths() },
        { year: 1, population: 10, births: 3, deaths: 1, food: 600, deathsByCause: noDeaths() },
      ],
    });
    const payloads = gatherAll(sim);
    const pop = payloads.find((p) => p.id === 'population');
    expect(pop).toBeDefined();
    expect(pop!.kind).toBe('line');
    expect(pop!.points).toEqual([
      { x: 'Y0', y: 8 },
      { x: 'Y1', y: 10 },
    ]);
    expect(pop!.value).toBe(10);
  });

  it('returns age pyramid bar chart from villagers', () => {
    const sim = bindings({
      villagers: [
        makeVillager({ id: 1, ageDays: 360 * 2, dead: false }),
        makeVillager({ id: 2, ageDays: 360 * 12, dead: false }),
        makeVillager({ id: 3, ageDays: 360 * 45, dead: false }),
      ],
    });
    const payloads = gatherAll(sim);
    const pyramid = payloads.find((p) => p.id === 'age-pyramid');
    expect(pyramid).toBeDefined();
    expect(pyramid!.kind).toBe('bar');
    expect(pyramid!.bars).toBeDefined();
    const total = (pyramid!.bars ?? []).reduce(
      (s, b) => s + b.value,
      0,
    );
    expect(total).toBe(3);
  });

  it('returns deaths by cause bar chart with one bar per DeathCause', () => {
    const causes: Record<DeathCause, number> = {
      starvation: 2,
      cold: 1,
      thirst: 0,
      health: 3,
      oldAge: 0,
      infant: 0,
      fire: 1,
      disease: 0,
      famine: 0,
      storm: 0,
      flood: 0,
      wolf: 0,
      blight: 0,
      livestock: 0,
      accident: 0,
      other: 0,
    };
    const sim = bindings({ deathsByCause: causes });
    const payloads = gatherAll(sim);
    const chart = payloads.find((p) => p.id === 'deaths-by-cause');
    expect(chart).toBeDefined();
    expect(chart!.kind).toBe('bar');
    expect(chart!.value).toBe(7); // 2 + 1 + 3 + 1
    const bars = chart!.bars as { label: string; value: number }[];
    // Every DeathCause gets a bar: 16 bars, one per cause.
    expect(bars.length).toBe(16);
    expect(bars.map((b) => b.label).sort()).toEqual([
      'Accident', 'Blight', 'Cold', 'Disease', 'Famine', 'Flood', 'Health',
      'Infant', 'Livestock', 'Old age', 'Other', 'Starvation', 'Storm',
      'Thirst', 'Wolf', 'Fire',
    ].sort());
    expect(bars.find((b) => b.label === 'Starvation')!.value).toBe(2);
    expect(bars.find((b) => b.label === 'Cold')!.value).toBe(1);
    expect(bars.find((b) => b.label === 'Health')!.value).toBe(3);
    expect(bars.find((b) => b.label === 'Fire')!.value).toBe(1);
    // Zero-valued causes still render a bar.
    expect(bars.find((b) => b.label === 'Thirst')!.value).toBe(0);
    expect(bars.find((b) => b.label === 'Other')!.value).toBe(0);
  });

  it('returns temperature stat from climate snapshot', () => {
    const sim = bindings({ temperature: 12, season: 1, dayOfYear: 100 });
    const payloads = gatherAll(sim);
    const temp = payloads.find((p) => p.id === 'temperature');
    expect(temp).toBeDefined();
    expect(temp!.kind).toBe('stat');
    expect(temp!.value).toContain('12.0');
    expect(temp!.subtitle).toContain('season 1');
  });

  it('returns ecology bar chart from ecology state', () => {
    const sim = bindings({ animalPop: [10, 5, 3, 2], fishStock: [0.5, 0.5] });
    const payloads = gatherAll(sim);
    const eco = payloads.find((p) => p.id === 'ecology');
    expect(eco).toBeDefined();
    expect(eco!.kind).toBe('bar');
    expect(eco!.bars).toHaveLength(4);
    expect(eco!.value).toBe(50); // avg fish 0.5 * 100
  });

  it('returns no data when yearlyRecords is empty', () => {
    const sim = bindings({ yearlyRecords: [] });
    const payloads = gatherAll(sim);
    const pop = payloads.find((p) => p.id === 'population');
    expect(pop).toBeUndefined();
    const food = payloads.find((p) => p.id === 'food-stock');
    expect(food).toBeUndefined();
  });

  it('skips providers that throw (sim not ready)', () => {
    const sim = {
      ...bindings(),
      yearlyRecords: () => {
        throw new Error('not ready');
      },
    } as unknown as SimBindings;
    const payloads = gatherAll(sim);
    const ids = payloads.map((p) => p.id);
    expect(ids).toContain('temperature');
    expect(ids).toContain('ecology');
    expect(ids).not.toContain('population');
  });
});

describe('Statistics panel: shell rendering', () => {
  it('renders a statistics panel with all chart panels', () => {
    const sim = bindings({
      yearlyRecords: [
        { year: 0, population: 8, births: 2, deaths: 0, food: 500, deathsByCause: noDeaths() },
      ],
    });
    const html = renderStatisticsShell(sim);
    expect(html).toContain('Statistics');
    expect(html).toContain('observer-statistics');
    expect(html).toContain('Population');
    expect(html).toContain('Age pyramid');
    expect(html).toContain('Food stock');
    expect(html).toContain('Deaths by cause');
    expect(html).toContain('Temperature');
    expect(html).toContain('Ecology');
  });
  it('shows no data when no charts have data', () => {
    const sim = bindings({
      yearlyRecords: [],
      villagers: [],
      animalPop: [],
      fishStock: [],
    });
    const html = renderStatisticsShell(sim);
    // Ecology always has data; the other charts are empty.
    expect(html).toContain('Ecology');
    expect(html).not.toContain('Population');
    expect(html).not.toContain('Food stock');
  });
  });

describe('Statistics panel: ObserverUI mounting', () => {
  let ui: ObserverUI;
  let host: MiniElement;

  beforeEach(() => {
    host = (dom.body as unknown as MiniElement).appendChild(makeMini('div'));
    ui = new ObserverUI(bindings(), new Camera(800, 600));
  });

  afterEach(() => {
    ui.unmount();
  });

  it('mounts and renders the statistics region', () => {
    ui.mount(host as unknown as HTMLElement);
    const container = dom.getElementById('statistics');
    expect(container).not.toBeNull();
    expect(container!.innerHTML).toContain('observer-panel');
    expect(container!.innerHTML).toContain('observer-statistics');
    expect(container!.innerHTML).toContain('Statistics');
  });

  it('unmount clears the statistics region', () => {
    ui.mount(host as unknown as HTMLElement);
    expect(dom.getElementById('statistics')!.innerHTML).toContain(
      'observer-panel',
    );
    ui.unmount();
    expect(dom.getElementById('statistics')!.innerHTML).toBe('');
  });
});
