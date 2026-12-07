/**
 * A tiny DOM stand-in for observer panel tests: the five index.html panel
 * containers, createElement and getElementById. Importing this module
 * installs it as `globalThis.document`, so import it before any UI module.
 */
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

export type MiniElement = {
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

export function makeMini(tag: string, attrs: Attrs = {}): MiniElement {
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
export const dom = {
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
