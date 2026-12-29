/**
 * Redraws a panel in place: an element already on screen stays the same node
 * and takes the new attributes and text. Replacing it would move keyboard
 * focus to <body> and lose a click held across the redraw. A list whose items
 * come and go names each with data-key.
 */

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

const keyOf = (node: Node): string | null =>
  node.nodeType === ELEMENT_NODE ? (node as Element).getAttribute('data-key') : null;

const sameKind = (a: Node, b: Node): boolean => a.nodeName === b.nodeName && keyOf(a) === keyOf(b);

function morphElement(from: Element, to: Element): void {
  for (const { name, value } of Array.from(to.attributes)) {
    if (from.getAttribute(name) !== value) from.setAttribute(name, value);
  }
  for (const { name } of Array.from(from.attributes)) {
    // The user opens a <details>; the new html does not know.
    if (to.getAttribute(name) === null && !(from.nodeName === 'DETAILS' && name === 'open')) from.removeAttribute(name);
  }
  morphChildren(from, to);
}

/** Make the children of `from` read as those of `to`, keeping what it can.
 *  Nodes of `to` that have no match move over to `from`. */
export function morphChildren(from: Node, to: Node): void {
  let at = 0;
  for (const next of Array.from(to.childNodes)) {
    const rest = Array.from(from.childNodes).slice(at);
    const key = keyOf(next);
    // A keyed item is looked for further on (what lay between is gone); any
    // other node only where it stands.
    const found =
      key === null ? (rest[0] && sameKind(rest[0], next) ? 0 : -1) : rest.findIndex((n) => sameKind(n, next));
    if (found < 0) {
      from.insertBefore(next, rest[0] ?? null);
    } else {
      for (const gone of rest.slice(0, found)) from.removeChild(gone);
      const kept = rest[found]!;
      if (kept.nodeType === TEXT_NODE) {
        if (kept.nodeValue !== next.nodeValue) kept.nodeValue = next.nodeValue;
      } else if (kept.nodeType === ELEMENT_NODE) {
        morphElement(kept as Element, next as Element);
      }
    }
    at += 1;
  }
  for (const gone of Array.from(from.childNodes).slice(at)) from.removeChild(gone);
}

/** Show `html` inside `container`, keeping the elements already there. */
export function setHtml(container: Element, html: string): void {
  const template = typeof document === 'undefined' ? null : document.createElement('template');
  // The test DOM stand-in parses no templates.
  if (!template?.content) {
    container.innerHTML = html;
    return;
  }
  template.innerHTML = html;
  morphChildren(container, template.content);
}
