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

/** The middle of a width x height canvas: its central half in each direction.
 *  Follow mode centres the followed villager on the canvas (renderer/follow.ts),
 *  so the villager and the work site beside it are in here while watching. */
export function centreRegion(width: number, height: number): Rect {
  return { left: width / 4, top: height / 4, right: (width * 3) / 4, bottom: (height * 3) / 4 };
}

/** Ids of the boxes covering part of the canvas centre region (touching its
 *  edge is clear): the panels that hide the watched villager and its work. */
export function panelsOverCentre(boxes: readonly Box[], width: number, height: number): string[] {
  const centre: Box = { id: '\u0000centre', rect: centreRegion(width, height) };
  return boxes.filter((b) => findOverlaps([b, centre]).length > 0).map((b) => b.id);
}

/** The biggest rectangle of a width x height screen that no box covers (boxes
 *  may touch its edges): the clear map the camera frames the town in. Every
 *  maximal clear rectangle has each side on the screen edge or a box edge, so
 *  those edges are the only candidates. Ties keep the first found. */
export function largestClearRect(width: number, height: number, boxes: readonly Box[]): Rect {
  const clamp = (v: number, max: number): number => Math.min(Math.max(v, 0), max);
  const rects = boxes.map((b) => b.rect);
  const lefts = [0, ...rects.map((r) => clamp(r.right, width))];
  const rights = [width, ...rects.map((r) => clamp(r.left, width))];
  const tops = [0, ...rects.map((r) => clamp(r.bottom, height))];
  const bottoms = [height, ...rects.map((r) => clamp(r.top, height))];
  let best: Rect = { left: 0, top: 0, right: 0, bottom: 0 };
  let bestArea = 0;
  for (const left of lefts) {
    for (const right of rights) {
      if (right <= left) continue;
      for (const top of tops) {
        for (const bottom of bottoms) {
          const area = (right - left) * (bottom - top);
          if (bottom <= top || area <= bestArea) continue;
          const covered = rects.some((r) => r.left < right && r.right > left && r.top < bottom && r.bottom > top);
          if (covered) continue;
          best = { left, top, right, bottom };
          bestArea = area;
        }
      }
    }
  }
  return best;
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
