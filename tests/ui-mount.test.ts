import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  getState,
  villagers,
  villager,
  tile,
  triggerDisaster,
  save,
  load,
  villagerPosition,
} from '../src/worker/index.js';
import { Camera } from '../src/renderer/camera.js';
import { ObserverUI, SPEEDS, OVERLAY_IDS } from '../src/ui/observer.js';
import { TICKS_PER_YEAR, type SimBindings } from '../src/ui/types.js';
import type { VillagerRecord } from '../src/sim/genealogy.js';
import type { ChronicleEntry } from '../src/sim/council.js';

// ---- minimal DOM shim (vitest runs in Node, no real document) ------------

type Attrs = Record<string, string>;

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

const VOID_TAGS: Record<string, true> = {
  br: true,
  hr: true,
  img: true,
  input: true,
  meta: true,
  link: true,
};

function makeMini(tag: string, attrs: Attrs = {}): MiniElement {
  const children: MiniElement[] = [];
  let inner = '';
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
    setAttribute: (name, value) => {
      attrs[name] = value;
    },
    getAttribute: (name) => attrs[name] ?? null,
    appendChild: (child) => {
      children.push(child);
      child.parent = el;
      return child;
    },
    removeChild: (child) => {
      const i = children.indexOf(child);
      if (i >= 0) {
        children.splice(i, 1);
        child.parent = null;
      }
    },
    querySelector: (selector) => querySelectorOne(el, selector),
    get className() {
      return attrs['class'] ?? '';
    },
    set className(value) {
      attrs['class'] = value;
    },
    get id() {
      return attrs['id'] ?? '';
    },
    set id(value) {
      attrs['id'] = value;
    },
    get parentElement() {
      return this.parent;
    },
  };
  return el;
}

type Selector = {
  tag?: string;
  id?: string;
  class?: string;
  attrs: [string, string][];
};

function parseSelector(selector: string): Selector {
  const sel: Selector = { attrs: [] };
  const m = selector.match(/^([A-Za-z0-9-]*)(#([A-Za-z0-9_-]+))?(\.([A-Za-z0-9_-]+))?(\[[A-Za-z0-9_-]+="[^"]*"\])?$/);
  if (m) {
    if (m[1]) sel.tag = m[1];
    if (m[3]) sel.id = m[3];
    if (m[5]) sel.class = m[5];
    if (m[6]) {
      const am = m[6].match(/^\[([A-Za-z0-9_-]+)="([^"]*)"\]$/);
      if (am) sel.attrs.push([am[1], am[2]]);
    }
    return sel;
  }
  const am = selector.match(/^\[([A-Za-z0-9_-]+)="([^"]*)"\]$/);
  if (am) {
    sel.attrs.push([am[1], am[2]]);
    return sel;
  }
  return sel;
}

function matches(node: MiniElement, sel: Selector): boolean {
  if (sel.tag && node.tag !== sel.tag) return false;
  if (sel.id && node.attrs['id'] !== sel.id) return false;
  if (sel.class && !node.attrs['class']?.split(/\s+/).includes(sel.class)) {
    return false;
  }
  for (const [name, value] of sel.attrs) {
    if (node.attrs[name] !== value) return false;
  }
  return true;
}

function querySelectorOne(root: MiniElement, selector: string): MiniElement | null {
  const sel = parseSelector(selector);
  const stack: MiniElement[] = [...root.children];
  while (stack.length) {
    const node = stack.shift()!;
    if (matches(node, sel)) return node;
    stack.unshift(...node.children);
  }
  return null;
}

const ATTR_RE = /([A-Za-z0-9-]+)="([^"]*)"|([A-Za-z0-9-]+)=([^\s>]*)/g;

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
    const isComment = tagContent.startsWith('!');
    if (isClose || isComment) {
      if (isClose) {
        const name = tagContent.slice(1).trim().split(/\s/)[0];
        if (stack.length && stack[stack.length - 1].tag === name) {
          stack.pop();
        }
      }
      i = close + 1;
      continue;
    }
    const parts = tagContent.trim().split(/\s+/);
    const tag = parts[0];
    const attrStr = tagContent.slice(tag.length).trim();
    const attrs: Attrs = {};
    let am: RegExpExecArray | null;
    ATTR_RE.lastIndex = 0;
    while ((am = ATTR_RE.exec(attrStr))) {
      const name = am[1] ?? am[3];
      const value = am[2] ?? am[4];
      attrs[name] = value;
    }
    const el = makeMini(tag, attrs);
    if (stack.length) {
      stack[stack.length - 1].children.push(el);
      el.parent = stack[stack.length - 1];
    } else {
      roots.push(el);
    }
    if (!tagContent.endsWith('/') && !VOID_TAGS[tag]) {
      stack.push(el);
    }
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
const elements = new Map<string, MiniElement>();
const app = makeMini('div');
app.id = 'app';
for (const id of ['inspector', 'chronicle', 'overlays', 'controls']) {
  const el = makeMini('div');
  el.id = id;
  el.className = 'shell ' + id;
  elements.set(id, el);
}
type MiniDocument = {
  createElement: (tag: string) => MiniElement;
  getElementById: (id: string) => MiniElement | null;
  body: MiniElement;
  documentElement: MiniElement;
};
const dom: MiniDocument = {
  createElement: (tag: string) => makeMini(tag),
  getElementById: (id: string): MiniElement | null => {
    const found = elements.get(id);
    if (found) return found;
    // Fall back to a tree search for elements created via innerHTML.
    const roots: MiniElement[] = [dom.body, dom.documentElement, ...elements.values()];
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
};

Object.defineProperty(globalThis, 'document', {
  value: dom,
  writable: true,
  configurable: true,
});

function bindings(): SimBindings {
  return {
    init: () => ({ ticksPerYear: TICKS_PER_YEAR }),
    tick: () => 0,
    getState: () => getState(),
    world: () => {
      throw new Error('world: not used by mount tests');
    },
    villagers,
    villager,
    villagerPosition,
    tile,
    animals: () => [],
    animal: () => undefined,
    buildings: () => [],
    building: () => undefined,
    buildingAt: () => undefined,
    treeAt: () => undefined,
    ecologyState: () => {
      throw new Error('ecologyState: not used by mount tests');
    },
    climateSnapshot: () => {
      throw new Error('climateSnapshot: not used by mount tests');
    },
    chronicle: () => [],
    disasterEvents: () => [],
    yearlyRecords: () => [],
    getDeathsByCause: () => ({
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
    }),
    triggerDisaster,
    save,
    load,
  };
}

describe('Observer UI: mount and shell regions', () => {
  let ui: ObserverUI;
  let host: MiniElement;

  beforeEach(() => {
    host = dom.body.appendChild(makeMini('div'));
    ui = new ObserverUI(bindings(), new Camera(800, 600));
  });

  afterEach(() => {
    ui.unmount();
  });

  it('mounts a root element and renders all four shell regions', () => {
    const root = ui.mount(host as unknown as HTMLElement);
    expect(root.id).toBe('observer-root');
    expect(root.className).toContain('observer');

    for (const id of ['inspector', 'chronicle', 'overlays', 'controls']) {
      const container = dom.getElementById(id);
      expect(container).not.toBeNull();
      expect(container!.innerHTML).toContain('observer-panel');
      expect(container!.innerHTML).toContain(`<h2>${id[0].toUpperCase()}${id.slice(1)}</h2>`);
    }
  });

  it('renders the inspector detail placeholder', () => {
    ui.mount(host as unknown as HTMLElement);
    const detail = dom.getElementById('observer-inspector-detail');
    expect(detail).not.toBeNull();
    expect(detail!.textContent).toContain('Select a villager or tile to inspect.');
  });

  it('populates the inspector detail when a villager is selected', () => {
    const v: VillagerRecord = {
      id: 3,
      name: 'Alda',
      sex: 'female',
      ageDays: 360 * 20,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      dead: false,
      causeOfDeath: null,
      ageAtDeath: null,
      bornTick: 0,
    };
    const ui = new ObserverUI({
      ...bindings(),
      villagers: () => [v],
      villager: (id) => (id === v.id ? v : undefined),
    });
    ui.mount(host as unknown as HTMLElement);
    ui.selectVillager(v.id);
    const detail = dom.getElementById('observer-inspector-detail');
    expect(detail).not.toBeNull();
    expect(detail!.textContent).toContain('Alda');
    expect(detail!.textContent).toContain('20 years');
  });

  it('renders one overlay button per overlay id', () => {
    ui.mount(host as unknown as HTMLElement);
    const list = dom.getElementById('observer-overlay-list')!;
    for (const id of OVERLAY_IDS) {
      const btn = list.querySelector(`button[data-overlay="${id}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.getAttribute('aria-pressed')).toBe('false');
    }
  });

  it('renders one speed button per speed level', () => {
    ui.mount(host as unknown as HTMLElement);
    const list = dom.getElementById('observer-speed-list')!;
    for (const s of SPEEDS) {
      const btn = list.querySelector(`button[data-speed="${s}"]`);
      expect(btn).not.toBeNull();
      // Pause is drawn as a pause glyph, every other speed as N×.
      expect(btn!.textContent).toContain(s === 0 ? '❚❚' : `${s}×`);
    }
  });

  it('renders action buttons', () => {
    ui.mount(host as unknown as HTMLElement);
    const actions = dom.getElementById('observer-action-buttons')!;
    for (const action of ['new-world', 'save', 'load']) {
      const btn = actions.querySelector(`button[data-action="${action}"]`);
      expect(btn).not.toBeNull();
    }
  });

  it('re-renders regions when mounted again after unmount', () => {
    ui.mount(host as unknown as HTMLElement);
    ui.unmount();
    ui.mount(host as unknown as HTMLElement);
    for (const id of ['inspector', 'chronicle', 'overlays', 'controls']) {
      const container = dom.getElementById(id);
      expect(container!.innerHTML).toContain('observer-panel');
    }
  });

  it('throws when mounting twice without unmount', () => {
    ui.mount(host as unknown as HTMLElement);
    expect(() => ui.mount(host as unknown as HTMLElement)).toThrow(/already mounted/);
    ui.unmount();
  });

  it('unmount clears the root and all shell regions', () => {
    const root = ui.mount(host as unknown as HTMLElement);
    expect(root.parentElement).toBe(host);
    ui.unmount();
    expect(root.parentElement).toBeNull();
    for (const id of ['inspector', 'chronicle', 'overlays', 'controls']) {
      expect(dom.getElementById(id)!.innerHTML).toBe('');
    }
  });
  it('toggleOverlay rejects a bogus overlay id', () => {
    const bogus = 'not-an-overlay' as unknown as never;
    expect(() => ui.toggleOverlay(bogus)).toThrow(RangeError);
  });

  it('toggleOverlay toggles a valid overlay on and off', () => {
    const id = OVERLAY_IDS[0];
    expect(ui.overlayActive(id)).toBe(false);
    ui.toggleOverlay(id);
    expect(ui.overlayActive(id)).toBe(true);
    ui.toggleOverlay(id);
    expect(ui.overlayActive(id)).toBe(false);
  });
  it('lists council chronicle decisions each with a reason', () => {
    const entries: ChronicleEntry[] = [
      {
        decision: 'Council orders woodcutter: firewood forecast shortfall',
        type: 'project',
        reasons: ['firewood stock 40 kg; consumption 10 kg/month', 'costs 5 budget; 1-month build'],
        tick: 100,
        year: 0,
        month: 2,
        projectId: 'woodcutter',
      },
      {
        decision: 'Defer expand-farming: planning budget exhausted this month',
        type: 'deferral',
        reasons: [
          'problem severity 3 cannot be funded this month (budget 10)',
          'grain shortfall 200 kg over the 6-month forecast',
        ],
        tick: 100,
        year: 0,
        month: 2,
      },
    ];
    const ui = new ObserverUI({
      ...bindings(),
      chronicle: () => entries,
    });
    ui.mount(host as unknown as HTMLElement);
    const list = dom.getElementById('observer-chronicle-list')!;
    expect(list).not.toBeNull();
    expect(list.textContent).toContain('Council orders woodcutter');
    expect(list.textContent).toContain('Defer expand-farming');
    for (const reason of [
      'firewood stock 40 kg; consumption 10 kg/month',
      'costs 5 budget; 1-month build',
      'problem severity 3 cannot be funded this month (budget 10)',
      'grain shortfall 200 kg over the 6-month forecast',
    ]) {
      expect(list.textContent).toContain(reason);
    }
  });
  it('reflects overlay toggle state in the rendered button aria-pressed', () => {
    ui.mount(host as unknown as HTMLElement);
    const id = OVERLAY_IDS[0];
    const overlayList = () => dom.getElementById('observer-overlay-list')!;
    const btn = () => overlayList().querySelector(`button[data-overlay="${id}"]`)!;
    ui.toggleOverlay(id);
    ui.renderAll();
    expect(btn().getAttribute('aria-pressed')).toBe('true');
    ui.toggleOverlay(id);
    ui.renderAll();
    expect(btn().getAttribute('aria-pressed')).toBe('false');
  });
  it('reflects the current speed in the rendered speed button aria-pressed', () => {
    ui.mount(host as unknown as HTMLElement);
    const speedList = () => dom.getElementById('observer-speed-list')!;
    const btn = (s: string) => speedList().querySelector(`button[data-speed="${s}"]`)!;
    expect(btn('1').getAttribute('aria-pressed')).toBe('true');
    ui.setSpeed(10);
    ui.renderAll();
    expect(btn('1').getAttribute('aria-pressed')).toBe('false');
    expect(btn('10').getAttribute('aria-pressed')).toBe('true');
  });

  it('selectVillager follows the selected villager with the follow camera', () => {
    const camera = new Camera(960, 640);
    const customUi = new ObserverUI(
      {
        ...bindings(),
        villagerPosition: () => ({ x: 50, y: 60 }),
      },
      camera,
    );
    customUi.mount(host as unknown as HTMLElement);
    customUi.selectVillager(3);
    const state = customUi.cameraState();
    expect(state).not.toBeNull();
    expect(state!.x).toBe(50);
    expect(state!.y).toBe(60);
  });

  it('selectVillager does not throw when the villager has no known position', () => {
    const camera = new Camera(960, 640);
    const customUi = new ObserverUI(
      {
        ...bindings(),
        villagerPosition: () => null,
      },
      camera,
    );
    expect(() => customUi.selectVillager(3)).not.toThrow();
    expect(customUi.cameraState()!.x).toBe(0);
    expect(customUi.cameraState()!.y).toBe(0);
  });
});
