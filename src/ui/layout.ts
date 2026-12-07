/**
 * Screen layout check: the HUD status strip and the observer panels must not
 * cover each other (docs/devlog/24-final.md bug 3). measureLayout() reads the
 * live DOM bounding boxes; findOverlaps() is the pure verdict over them.
 * scripts/check-layout.mjs runs both in a real browser at 1280x720 and
 * 1920x1080.
 */

export type Rect = { left: number; top: number; right: number; bottom: number };
export type Box = { id: string; rect: Rect };
export type Overlap = { a: string; b: string; rect: Rect };

/** Element ids that share the screen: the renderer's HUD strip (Renderer.ts)
 *  and the observer panels (index.html). */
export const LAYOUT_IDS: readonly string[] = ['hud', 'controls', 'overlays', 'inspector', 'chronicle', 'statistics'];

/** Every pair of boxes whose areas intersect, with the shared rectangle.
 *  Boxes that only touch along an edge are clear. */
export function findOverlaps(boxes: readonly Box[]): Overlap[] {
  const out: Overlap[] = [];
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!.rect;
      const b = boxes[j]!.rect;
      const rect = {
        left: Math.max(a.left, b.left),
        top: Math.max(a.top, b.top),
        right: Math.min(a.right, b.right),
        bottom: Math.min(a.bottom, b.bottom),
      };
      if (rect.right > rect.left && rect.bottom > rect.top) out.push({ a: boxes[i]!.id, b: boxes[j]!.id, rect });
    }
  }
  return out;
}

type Measurable = {
  getBoundingClientRect(): { left: number; top: number; right: number; bottom: number; width: number; height: number };
};

/** Calls back whenever the element's size changes. */
export type ObserveResize = (el: Measurable, onResize: () => void) => void;

/** ResizeObserver, or nothing where there is none (the vitest DOM shim). */
const browserObserve: ObserveResize = (el, onResize) => {
  if (typeof ResizeObserver === 'undefined') return;
  new ResizeObserver(onResize).observe(el as unknown as Element);
};

/** Keep `cssVar` on the root element set to the element's bottom edge (px),
 *  so a panel below it can sit at calc(var(cssVar) + gap) however tall the
 *  element grows (the control bar gains a row in debug mode and a status
 *  line after save/load). */
export function publishBottom(
  el: Measurable,
  cssVar: string,
  root: { style: { setProperty(name: string, value: string): void } },
  observe: ObserveResize = browserObserve,
): void {
  const update = (): void => root.style.setProperty(cssVar, `${Math.ceil(el.getBoundingClientRect().bottom)}px`);
  update();
  observe(el, update);
}

/** Bounding boxes of the LAYOUT_IDS elements on screen. Missing elements and
 *  hidden ones (display:none, or empty: zero width or height) are skipped. */
export function measureLayout(doc: { getElementById(id: string): Measurable | null }): Box[] {
  const boxes: Box[] = [];
  for (const id of LAYOUT_IDS) {
    const r = doc.getElementById(id)?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) continue;
    boxes.push({ id, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } });
  }
  return boxes;
}
