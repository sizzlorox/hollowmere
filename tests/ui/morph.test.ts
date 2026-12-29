import { describe, expect, it } from 'vitest';
import { inspectorHtml } from '../../src/ui/inspector.js';
import { morphChildren } from '../../src/ui/morph.js';
import type { SimBindings } from '../../src/ui/types.js';

class FakeNode {
  parentNode: FakeNode | null = null;
  readonly childNodes: FakeNode[] = [];
  nodeValue: string | null = null;
  private readonly attrs = new Map<string, string>();

  constructor(
    readonly nodeName: string,
    attrs: Record<string, string> = {},
    children: FakeNode[] = [],
  ) {
    for (const [name, value] of Object.entries(attrs)) this.attrs.set(name, value);
    for (const child of children) this.insertBefore(child, null);
  }

  get nodeType(): number {
    return this.nodeName === '#text' ? 3 : 1;
  }
  get attributes(): { name: string; value: string }[] {
    return [...this.attrs].map(([name, value]) => ({ name, value }));
  }
  getAttribute(name: string): string | null {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.attrs.set(name, value);
  }
  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }
  insertBefore(node: FakeNode, before: FakeNode | null): void {
    node.parentNode?.removeChild(node);
    const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
  }
  removeChild(node: FakeNode): void {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
  }
}

const text = (value: string): FakeNode => Object.assign(new FakeNode('#text'), { nodeValue: value });
const el = (name: string, attrs: Record<string, string> = {}, ...children: FakeNode[]): FakeNode =>
  new FakeNode(name, attrs, children);
const morph = (from: FakeNode, to: FakeNode): void => morphChildren(from as unknown as Node, to as unknown as Node);

describe('morphChildren: a redrawn panel keeps the elements it already shows', () => {
  it('keeps a button and takes its new attributes and text, so focus and a held click stay on it', () => {
    const button = el('BUTTON', { 'aria-pressed': 'false', title: 'old' }, text('World ▸'));
    const root = el('DIV', {}, button);
    morph(root, el('DIV', {}, el('BUTTON', { 'aria-pressed': 'true' }, text('World ▾'))));
    expect(root.childNodes[0]).toBe(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    expect(button.getAttribute('title')).toBeNull();
    expect(button.childNodes[0]!.nodeValue).toBe('World ▾');
  });

  it('adds a new keyed entry above the listed ones without moving them', () => {
    const entry = (key: string): FakeNode => el('DIV', { 'data-key': key }, text(key));
    const [a, b] = [entry('a'), entry('b')];
    const root = el('DIV', {}, a, b);
    morph(root, el('DIV', {}, entry('new'), entry('a')));
    expect(root.childNodes.map((n) => n.getAttribute('data-key'))).toEqual(['new', 'a']);
    expect(root.childNodes[1]).toBe(a);
    expect(b.parentNode).toBeNull();
  });

  it('drops an entry that left the middle of the list and keeps the one after it', () => {
    const entry = (key: string): FakeNode => el('DIV', { 'data-key': key });
    const c = entry('c');
    const root = el('DIV', {}, entry('a'), entry('b'), c);
    morph(root, el('DIV', {}, entry('a'), entry('c')));
    expect(root.childNodes[1]).toBe(c);
    expect(root.childNodes).toHaveLength(2);
  });

  it('keeps a section the user opened open', () => {
    const details = el('DETAILS', { open: '' });
    const root = el('DIV', {}, details);
    morph(root, el('DIV', {}, el('DETAILS')));
    expect(details.getAttribute('open')).toBe('');
  });

  it('replaces an element of another kind and removes what is gone', () => {
    const root = el('DIV', {}, el('P', {}, text('Loading…')), el('P'));
    const heading = el('H3', {}, text('Alden'));
    morph(root, el('DIV', {}, heading));
    expect(root.childNodes).toEqual([heading]);
  });
});

/** The inspector's markup as fake nodes (it has no void elements). */
function parsed(html: string): FakeNode {
  const open = [el('DIV')];
  for (const [, closing, name, attrs, words] of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>|([^<]+)/g)) {
    const parent = open.at(-1)!;
    if (words !== undefined) parent.insertBefore(text(words), null);
    else if (closing) open.pop();
    else {
      const node = el(name!.toUpperCase());
      for (const [, key, value] of attrs!.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) node.setAttribute(key!, value ?? '');
      parent.insertBefore(node, null);
      open.push(node);
    }
  }
  return open[0]!;
}

function villagerInspector(homeStock: object | null): FakeNode {
  const villager = { id: 0, name: 'Alden', sex: 'male', ageDays: 7000, bornTick: 0, children: [], dead: false };
  const agent = {
    needs: [],
    plan: [],
    home: homeStock ? 'woodenHouse #3' : null,
    homeStock,
    inventory: [],
    skills: {},
    traits: {},
    relationships: [],
    memories: [],
  };
  const sim = {
    villagers: () => [villager],
    villager: () => villager,
    villagerAgent: () => agent,
    townEvents: () => [],
  } as unknown as SimBindings;
  return parsed(inspectorHtml({ sim, selection: { kind: 'villager', id: 0, x: null, y: null } }));
}

describe('morphChildren on the villager inspector', () => {
  it('keeps the folded sections when a row above them goes: a villager who loses their home', () => {
    const root = villagerInspector({ foodKg: 1, firewoodKg: 1, foodDays: 1, firewoodDays: 1 });
    const sections = (): FakeNode[] => root.childNodes.filter((n) => n.nodeName === 'DETAILS');
    const before = sections();
    expect(before).toHaveLength(5);
    morph(root, villagerInspector(null));
    sections().forEach((section, i) => expect(section).toBe(before[i]));
  });
});
