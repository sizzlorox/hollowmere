import * as PIXI from 'pixi.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import { glideCommand, type DrawCommand, type PlaceEntity } from '../frame.js';
import { besideFire } from '../beside-fire.js';
import { walkGlide } from '../interpolate.js';
import { buildingFootprint } from '../atlas.js';
import { HALF_TH, HALF_TW } from '../iso.js';
import { ROOF_SHARE } from '../see-through.js';
import { ANIMAL_ENTITY_ID_OFFSET, BUILDING_ENTITY_ID_OFFSET } from '../sim-feed.js';

/** What the inspector has selected (ObserverUI.getSelected() fits): an id for
 *  villagers (genealogy id), animals (ecology id) and buildings (index), tile
 *  coordinates for trees and tiles. */
export interface MarkedSelection {
  readonly kind: string;
  readonly id: number | null;
  readonly x: number | null;
  readonly y: number | null;
}

/** Where the selection marker goes this frame, in screen px. */
export interface SelectionMarker {
  /** Centre of the ground ring: the selected thing's feet (footprint middle
   *  for a building). */
  x: number;
  y: number;
  /** Ring radii: an iso ellipse, twice as wide as tall. */
  rx: number;
  ry: number;
  /** Just behind the selected sprite: the ring lies on the ground under it. */
  zIndex: number;
  /** Tip of the pointer above the sprite's top, or null for a bare tile. */
  pointer: { x: number; y: number } | null;
}

/** Fraction of a tile's half-width a one-tile ring spans. */
const UNIT_RING = 0.7;
/** Screen px (zoom 1) between the sprite's top and the pointer tip. */
const POINTER_GAP_PX = 3;

/** The draw command of what `s` selects, or null when it is not drawn. */
function markedCommand(s: MarkedSelection, commands: ReadonlyArray<DrawCommand>): DrawCommand | null {
  const entity = (kind: string, id: number): DrawCommand | null =>
    commands.find((c) => c.entityKind === kind && c.id === id) ?? null;
  switch (s.kind) {
    case 'villager':
      return s.id === null ? null : entity('villager', s.id);
    case 'animal':
      return s.id === null ? null : entity('animal', ANIMAL_ENTITY_ID_OFFSET + s.id);
    case 'building':
      return s.id === null ? null : entity('building', BUILDING_ENTITY_ID_OFFSET + s.id);
    case 'tree':
      return commands.find((c) => c.entityKind === 'tree' && c.tx === s.x && c.ty === s.y) ?? null;
    case 'tile':
      return commands.find((c) => c.kind === 'floor' && c.tx === s.x && c.ty === s.y) ?? null;
    default:
      return null;
  }
}

/** The marker for draw command `cmd` (entities: to size a building's ring). */
function markerOf(cmd: DrawCommand, entities: ReadonlyArray<PlaceEntity>, zoom: number): SelectionMarker {
  // A command's (x, y) is its tile's top-left: the tile centre is half a tile
  // right and down (frame.ts, art.ts footAnchor).
  let x = cmd.x + HALF_TW * zoom;
  let y = cmd.y + HALF_TH * zoom;
  let span = 1;
  if (cmd.entityKind === 'building') {
    const typeId = entities.find((e) => e.kind === 'building' && e.id === cmd.id)?.buildingType;
    const { w, h } = buildingFootprint(typeId);
    x += ((w - h) / 2) * HALF_TW * zoom;
    y += ((w + h - 2) / 2) * HALF_TH * zoom;
    span = (w + h) / 2;
  }
  const rx = HALF_TW * UNIT_RING * span * zoom;
  let pointer: SelectionMarker['pointer'] = null;
  if (cmd.kind === 'entity') {
    // The sprite's frame top (its anchor pixel lands on (cmd.x, cmd.y)), or a
    // building's roof: its frame's empty top would lift the pointer off it.
    const rise = cmd.anchor[1] * (cmd.entityKind === 'building' ? ROOF_SHARE : 1);
    pointer = { x, y: cmd.y - Math.round(rise + POINTER_GAP_PX) * zoom };
  }
  return { x, y, rx, ry: rx / 2, zIndex: cmd.zIndex - 0.001, pointer };
}

/** Where to draw the marker for selection `s` in a frame of `commands`, or
 *  null when nothing is selected or it is not on screen. */
export function selectionMarker(
  s: MarkedSelection,
  commands: ReadonlyArray<DrawCommand>,
  entities: ReadonlyArray<PlaceEntity>,
  zoom: number,
): SelectionMarker | null {
  const cmd = markedCommand(s, commands);
  return cmd ? markerOf(cmd, entities, zoom) : null;
}

const RING_COLOUR = 0xffd23a;
const OUTLINE_COLOUR = 0x1a1208;
/** Above every entity, like the effects layer. */
const POINTER_Z = Number.MAX_SAFE_INTEGER;
/** Pointer bob: amplitude (px at zoom 1) and period (ms). */
const BOB_PX = 1.5;
const BOB_MS = 900;

/**
 * The selection marker: a gold ring on the ground under whatever the
 * inspector has selected and a pointer over its head, gliding with a moving
 * villager or animal exactly as its sprite does (frame-render.ts). Reports
 * what it marked on the canvas (`data-selection-marker`) for app checks.
 */
export class SelectionMarkerSystem implements RendererSystem {
  readonly name = 'selection-marker';
  /** A twin of frame-render's glide, fed every mover as that one is: a glide
   *  judges the pace of the stream by all the steps it sees. */
  private readonly glide = walkGlide();
  private readonly gliding = new Set<string>();
  private ring: PIXI.Graphics | null = null;
  private pointer: PIXI.Graphics | null = null;
  private marked: string | null = null;

  constructor(private readonly selection: () => MarkedSelection) {}

  onInit(ctx: RendererContext): void {
    this.ring = new PIXI.Graphics();
    this.ring.eventMode = 'none';
    this.pointer = new PIXI.Graphics();
    this.pointer.eventMode = 'none';
    this.pointer.zIndex = POINTER_Z;
    ctx.worldContainer.addChild(this.ring, this.pointer);
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    const ring = this.ring;
    const pointer = this.pointer;
    if (!ring || !pointer) return;
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    const zoom = ctx.camera.state.zoom;
    const s = this.selection();
    let cmd = markedCommand(s, commands);
    this.gliding.clear();
    for (const c of commands) {
      if (c.entityKind !== 'villager' && c.entityKind !== 'animal') continue;
      this.gliding.add(c.key);
      const p = besideFire(this.glide.at(c.key, c.tx, c.ty, now), ctx.campfire);
      if (c.key === cmd?.key && (p.x !== c.tx || p.y !== c.ty)) cmd = glideCommand(c, p.x, p.y, zoom);
    }
    this.glide.prune(this.gliding);
    const m = cmd ? markerOf(cmd, ctx.entities, zoom) : null;
    ring.clear();
    pointer.clear();
    this.report(ctx, m ? `${s.kind}:${s.id ?? `${s.x},${s.y}`}` : null);
    if (!m) return;
    const line = Math.max(2, zoom * 1.5);
    ring.zIndex = m.zIndex;
    ring.ellipse(m.x, m.y, m.rx, m.ry).stroke({ color: OUTLINE_COLOUR, width: line + 2, alpha: 0.6 });
    ring.ellipse(m.x, m.y, m.rx, m.ry).stroke({ color: RING_COLOUR, width: line });
    if (m.pointer) {
      const bob = Math.round(Math.sin((now / BOB_MS) * Math.PI * 2) * BOB_PX * zoom);
      const { x } = m.pointer;
      const y = m.pointer.y + bob;
      const half = 4 * zoom;
      pointer.poly([x, y, x - half, y - half * 1.4, x + half, y - half * 1.4]);
      pointer.fill({ color: RING_COLOUR }).stroke({ color: OUTLINE_COLOUR, width: Math.max(1, zoom / 2) });
    }
  }

  /** Mirror what is marked onto the canvas so a page check can see it. */
  private report(ctx: RendererContext, marked: string | null): void {
    if (marked === this.marked) return;
    this.marked = marked;
    const canvas = ctx.app?.canvas as HTMLCanvasElement | undefined;
    if (!canvas?.dataset) return;
    if (marked === null) delete canvas.dataset.selectionMarker;
    else canvas.dataset.selectionMarker = marked;
  }

  onOverlay(): string[] {
    return [`selection marker: ${this.marked ?? 'none'}`];
  }

  onDestroy(): void {
    this.ring?.destroy();
    this.pointer?.destroy();
    this.ring = null;
    this.pointer = null;
  }
}
