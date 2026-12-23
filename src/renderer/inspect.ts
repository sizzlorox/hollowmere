import type { RendererContext, RendererSystem } from './Renderer.js';
import type { ObserverUI } from '../ui/observer.js';
import type { DrawCommand } from './frame.js';
import { placeholderSpecs, type PlaceholderSpec } from './atlas.js';
import { spritePlacement } from './camera.js';
import { HALF_TH, HALF_TW } from './iso.js';
import { ANIMAL_ENTITY_ID_OFFSET, BUILDING_ENTITY_ID_OFFSET, CAMP_ENTITY_ID_OFFSET, TRADER_ENTITY_ID_OFFSET } from './sim-feed.js';

/** The inspector calls a click can make. */
export type InspectUI = Pick<
  ObserverUI,
  'selectVillager' | 'selectAnimal' | 'selectBuilding' | 'selectTree' | 'selectTile'
>;

/** A pointer that moves further than this (px, squared) is a drag, not a click. */
const CLICK_SLOP_SQ = 16;

const PLACEHOLDERS: ReadonlyMap<string, PlaceholderSpec> = new Map(placeholderSpecs().map((s) => [s.name, s]));

/**
 * Is (dx, dy), in unscaled sprite pixels from the top vertex of a wt x ht
 * footprint diamond, inside that diamond or inside it raised by up to `lift`
 * pixels (a box's walls)? For a fixed column dx the diamond spans one interval
 * of dy; the walls extend it upward by `lift`.
 */
function inFootprint(dx: number, dy: number, wt: number, ht: number, lift: number): boolean {
  const k = HALF_TH / HALF_TW;
  const top = Math.abs(dx) * k;
  const bottom = Math.min(2 * wt * HALF_TH - dx * k, 2 * ht * HALF_TH + dx * k);
  return top <= bottom && dy >= top - lift && dy <= bottom;
}

/** Does the drawn sprite of `cmd` cover screen pixel (sx, sy)? Uses the same
 *  placement as the frame renderer (spritePlacement), so a hit is what is seen. */
function covers(cmd: DrawCommand, sx: number, sy: number, zoom: number): boolean {
  const p = spritePlacement(cmd.x, cmd.y, cmd.anchor, zoom);
  const lx = (sx - p.x) / zoom;
  const ly = (sy - p.y) / zoom;
  if (cmd.kind === 'floor') return inFootprint(lx - HALF_TW, ly, 1, 1, 0);
  if (cmd.kind !== 'entity') return false; // cliff faces belong to no entity
  const spec = PLACEHOLDERS.get(cmd.placeholder);
  const w = cmd.frame?.w ?? spec?.w ?? 0;
  const h = cmd.frame?.h ?? spec?.h ?? 0;
  if (lx < 0 || ly < 0 || lx >= w || ly >= h) return false;
  if (spec?.shape === 'box' && cmd.texture === cmd.placeholder) {
    // A building placeholder is its footprint diamond with walls: corners of
    // the frame outside that shape are ground, not building.
    const ht = spec.foot[0] / HALF_TW;
    const wt = spec.w / HALF_TW - ht;
    const wall = spec.wallHeight ?? 0;
    return inFootprint(lx - ht * HALF_TW, ly - wall, wt, ht, wall);
  }
  return true;
}

/**
 * The front-most draw command under screen pixel (sx, sy): entities by their
 * drawn sprite (a building by its whole footprint and walls), else the floor
 * tile whose diamond holds the pixel. `commands` are in draw order (back to
 * front, as computeVisibleFrame returns them), so the last hit is the one on
 * top; a villager in front of a house wins where their sprites overlap.
 */
export function pickAt(
  commands: ReadonlyArray<DrawCommand>,
  sx: number,
  sy: number,
  zoom: number,
): DrawCommand | null {
  for (let i = commands.length - 1; i >= 0; i--) {
    if (covers(commands[i], sx, sy, zoom)) return commands[i];
  }
  return null;
}

/** Open the inspector on what `cmd` draws. Ids go back to what the bindings
 *  expect: villager id, ecology animal id, building array index, tile coords. */
function inspect(ui: InspectUI, cmd: DrawCommand): void {
  const id = cmd.id ?? 0;
  switch (cmd.kind === 'entity' ? cmd.entityKind : 'tile') {
    case 'villager':
      return ui.selectVillager(id);
    case 'animal':
      return ui.selectAnimal(id - ANIMAL_ENTITY_ID_OFFSET);
    case 'building':
      // A camp tent or stockpile is no council building: inspect its tile.
      if (id >= CAMP_ENTITY_ID_OFFSET) return ui.selectTile(cmd.tx, cmd.ty);
      return ui.selectBuilding(id - BUILDING_ENTITY_ID_OFFSET);
    case 'trader':
      if (id < TRADER_ENTITY_ID_OFFSET) return ui.selectTile(cmd.tx, cmd.ty);
      return ui.selectBuilding(id - TRADER_ENTITY_ID_OFFSET);
    case 'tree':
      return ui.selectTree(cmd.tx, cmd.ty);
    default:
      return ui.selectTile(cmd.tx, cmd.ty);
  }
}

/** Click-to-inspect for every entity kind: a click (not a drag) picks the
 *  front-most thing drawn under the cursor in the last frame (villager,
 *  individual animal, building footprint, tree, else the tile), opens it in the
 *  Observer UI inspector and marks its tile selected. Claims the click so the
 *  input system does not also handle it. */
export class ClickToInspectSystem implements RendererSystem {
  readonly name = 'click-to-inspect';
  private readonly ui: InspectUI;
  private commands: ReadonlyArray<DrawCommand> = [];
  private downX = 0;
  private downY = 0;

  constructor(ui: InspectUI) {
    this.ui = ui;
  }

  onFrame(_ctx: RendererContext, commands: DrawCommand[]): void {
    this.commands = commands;
  }

  onInput(ctx: RendererContext, evt: PointerEvent): boolean {
    if (evt.type === 'pointerdown') {
      this.downX = evt.clientX;
      this.downY = evt.clientY;
      return false; // let the input system own drag tracking
    }
    if (evt.type !== 'pointerup') return false;
    const dx = evt.clientX - this.downX;
    const dy = evt.clientY - this.downY;
    if (dx * dx + dy * dy > CLICK_SLOP_SQ) return false;

    const canvas = ctx.app.canvas;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const hit = pickAt(this.commands, evt.clientX - rect.left, evt.clientY - rect.top, ctx.camera.state.zoom);
    if (!hit) return false;
    ctx.selected = { tx: hit.tx, ty: hit.ty, kind: hit.entityKind ?? 'tile' };
    inspect(this.ui, hit);
    return true;
  }
}
