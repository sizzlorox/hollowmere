import * as PIXI from 'pixi.js';
import type { RendererContext, RendererSystem } from '../Renderer.js';
import { glideCommand, type DrawCommand } from '../frame.js';
import { walkGlide } from '../interpolate.js';
import type { ArtManifest, AssetEntry } from '../art.js';
import { placeholderSpecs, buildingFootprint } from '../atlas.js';
import { HALF_TH, HALF_TW } from '../iso.js';
import { BUILDING_ENTITY_ID_OFFSET } from '../sim-feed.js';
import simData from '../../../data/tuning.js';
import type { RenderBuilding, RenderClimate, SimRenderState } from '../../worker/render-state.js';
import { occupiedHouses, type RenderStateSource } from './lighting.js';
import { CampfireSprite, campfireEmitters, pitSprite } from './campfire.js';
import { EffectPainter, stripFrame, type EffectSprite } from './effect-sprites.js';
import { SmokeField, publishSmoke, puffAlpha, smokeTint, smokeView, type Emitter } from './smoke-field.js';

export { campfireEmitters } from './campfire.js';
export type { EffectSprite } from './effect-sprites.js';
export { MAX_SMOKE_PUFFS, SmokeField, smokeView, windToScreen } from './smoke-field.js';

/**
 * Chimney smoke and fire, drawn over the world from the live sim state.
 *
 * - Smoke: every lived-in house (lighting.ts occupiedHouses) whose fire is in,
 *   on a cold day or a day the town burned firewood (render-state `hearth`),
 *   puffs smoke from its chimney: the manifest entry's `chimney` pixel when the
 *   house is drawn with art that has one, else a point on the placeholder
 *   roof. Puffs are small and see-through: they rise, drift with today's wind
 *   and fade below a villager's height (smoke-field.ts); a cold hearth emits
 *   nothing and its last puffs die away.
 * - Fire: an animated flame cluster on every visible burning tile
 *   (render-state `fires`, which also covers burning buildings' footprints).
 *
 * Both draw from PixelLab art (manifest effect/fire, a looping flame strip,
 * and effect/smoke, one puff from birth to gone whose frame follows each
 * puff's age) once it is loaded; the drawn shapes only stand in without it.
 *
 * Emitters are recomputed from the frame's draw commands, so effects follow
 * the camera exactly. Pure presentation: reads the latest state, mutates no
 * sim state.
 */

const SPECS = new Map(placeholderSpecs().map((s) => [s.name, s] as const));

/** Screen point of frame pixel (px, py) of the sprite `cmd` draws. */
function framePoint(cmd: DrawCommand, px: number, py: number, zoom: number): { x: number; y: number } {
  return { x: cmd.x + (px - cmd.anchor[0]) * zoom, y: cmd.y + (py - cmd.anchor[1]) * zoom };
}

/** Frame pixel of the chimney on a placeholder building: above the back
 *  half of the footprint, a few pixels below the roof ridge. */
function placeholderChimney(cmd: DrawCommand, typeId: string): [number, number] | null {
  const spec = SPECS.get(cmd.placeholder);
  if (!spec) return null;
  const { w, h } = buildingFootprint(typeId);
  // Footprint centre relative to the origin tile centre, in screen px.
  const cx = spec.foot[0] + ((w - h) / 2) * HALF_TW;
  return [Math.round(cx + HALF_TW * 0.35), Math.round(Math.min(spec.h - 1, 4 + (spec.wallHeight ?? 0) * 0.2))];
}

/** Below this outdoor temperature (C) a lived-in house keeps its fire in:
 *  the villagers' comfort line (sim needs.warmth.comfortTemperature). */
export const HEATING_BELOW_C: number = simData.needs.warmth.comfortTemperature;

/** Whether house `b` smokes: someone lives in it (`occupied`, from
 *  occupiedHouses) and its fire is in, because the day is cold or because
 *  the town burned firewood today (render-state `hearth`). */
export function chimneySmokes(b: RenderBuilding, occupied: ReadonlySet<number>, climate: RenderClimate): boolean {
  if (!occupied.has(b.id)) return false;
  return b.hearth || climate.temperature < HEATING_BELOW_C;
}

/** One chimney per visible house that smokes (chimneySmokes), and per kiln
 *  drawn from a picture with smoke painted into it (`paintedSmokeRows`): the
 *  picture says its fire is in, so its smoke is live too. */
export function chimneyEmitters(
  state: SimRenderState,
  commands: ReadonlyArray<DrawCommand>,
  zoom: number,
  art: ArtManifest | null,
): Emitter[] {
  const occupied = occupiedHouses(state);
  const out: Emitter[] = [];
  for (const cmd of commands) {
    if (cmd.entityKind !== 'building' || cmd.id === undefined) continue;
    const b = state.buildings[cmd.id - BUILDING_ENTITY_ID_OFFSET];
    if (!b) continue;
    const entry = cmd.texture !== cmd.placeholder ? art?.entry(cmd.texture) : null;
    if (!entry?.paintedSmokeRows && !chimneySmokes(b, occupied, state.climate)) continue;
    const px = entry?.chimney ?? placeholderChimney(cmd, b.typeId);
    if (!px) continue;
    const p = framePoint(cmd, px[0], px[1], zoom);
    out.push({ key: `chimney:${b.id}`, x: p.x, y: p.y });
  }
  return out;
}

/** One flame per visible burning tile, on the tile centre. */
export function fireEmitters(state: SimRenderState, commands: ReadonlyArray<DrawCommand>, zoom: number): Emitter[] {
  if (state.fires.length === 0) return [];
  const burning = new Set(state.fires.map((f) => `${f.x},${f.y}`));
  const out: Emitter[] = [];
  for (const cmd of commands) {
    if (cmd.kind !== 'floor') continue;
    const k = `${cmd.tx},${cmd.ty}`;
    if (!burning.has(k)) continue;
    out.push({ key: `fire:${k}`, x: cmd.x + HALF_TW * zoom, y: cmd.y + HALF_TH * zoom });
  }
  return out;
}

/** How a carried load looks: a bundle of logs, a rock, a sack of food, a crate. */
export type LoadShape = 'logs' | 'rock' | 'sack' | 'crate';

/** One load drawn on a hauler's back, centred on (x, y) in screen px, at
 *  depth `zIndex`: just in front of its carrier, so what hides the carrier
 *  (a building in front) hides the load too. */
export interface CarriedGood {
  villager: number;
  item: string;
  shape: LoadShape;
  x: number;
  y: number;
  zIndex: number;
}

/** How far in front of its carrier a load sorts: far less than the gap to the
 *  next entity (entity depths differ by whole sublayers or column steps). */
const LOAD_DEPTH_EPSILON = 1e-7;

const LOG_GOODS = new Set(['log', 'plank', 'firewood', 'charcoal']);
const ROCK_GOODS = new Set(['stone', 'ironOre', 'clay', 'iron']);
/** 'food' is a load from the town's food store on its way home (haul.ts HouseholdGood). */
const FOOD_GOODS = new Set(['food', ...simData.items.filter((i) => i.category === 'food').map((i) => i.id)]);

/** The shape a load of `item` is drawn as. */
export function loadShape(item: string): LoadShape {
  if (LOG_GOODS.has(item)) return 'logs';
  if (ROCK_GOODS.has(item)) return 'rock';
  if (FOOD_GOODS.has(item)) return 'sack';
  return 'crate';
}

/** Screen px (zoom 1) above a villager's foot where its load sits: its
 *  shoulders on the 32 px villager frame. */
const LOAD_RISE_PX = 17;

/** A load on every visible villager that carries a good (render-state
 *  `carry`), riding on its shoulders. `place` moves a carrier's command to
 *  where its sprite is drawn this frame (its glide between tiles). */
export function carriedGoods(
  state: SimRenderState,
  commands: ReadonlyArray<DrawCommand>,
  zoom: number,
  place: (cmd: DrawCommand) => DrawCommand = (cmd) => cmd,
): CarriedGood[] {
  const carry = new Map<number, string>();
  for (const v of state.villagers) if (v.carry && !v.dead) carry.set(v.id, v.carry);
  if (carry.size === 0) return [];
  const out: CarriedGood[] = [];
  for (const command of commands) {
    if (command.entityKind !== 'villager' || command.id === undefined) continue;
    const item = carry.get(command.id);
    if (item === undefined) continue;
    const cmd = place(command);
    out.push({
      villager: command.id,
      item,
      shape: loadShape(item),
      // The command's x, y is its tile's corner; the foot is the tile centre.
      x: cmd.x + HALF_TW * zoom,
      y: cmd.y + (HALF_TH - LOAD_RISE_PX) * zoom,
      zIndex: cmd.zIndex + LOAD_DEPTH_EPSILON,
    });
  }
  return out;
}

/** A bar over a working villager's head: its left edge, top and width in
 *  screen px, filled `progress` (0..1) of the way. */
export interface WorkBar {
  villager: number;
  progress: number;
  x: number;
  y: number;
  width: number;
}

/** Screen px (zoom 1) of a work bar: its width, and its top above the tile
 *  centre (just over the head: the villager art stands its ~30 px figure a
 *  few px above the tile centre). */
const WORK_BAR_WIDTH_PX = 12;
const WORK_BAR_RISE_PX = 40;

/** A bar on every visible villager at work (render-state `workProgress`),
 *  filling toward its next load. `place` moves a worker's command to where its
 *  sprite is drawn this frame. */
export function workBars(
  state: SimRenderState,
  commands: ReadonlyArray<DrawCommand>,
  zoom: number,
  place: (cmd: DrawCommand) => DrawCommand = (cmd) => cmd,
): WorkBar[] {
  const progress = new Map<number, number>();
  for (const v of state.villagers) if (v.workProgress !== undefined && !v.dead) progress.set(v.id, v.workProgress);
  if (progress.size === 0) return [];
  const width = WORK_BAR_WIDTH_PX * zoom;
  const out: WorkBar[] = [];
  for (const command of commands) {
    if (command.entityKind !== 'villager' || command.id === undefined) continue;
    const p = progress.get(command.id);
    if (p === undefined) continue;
    const cmd = place(command);
    // A command's x, y is its tile's corner; the foot is the tile centre.
    const foot = { x: cmd.x + HALF_TW * zoom, y: cmd.y + HALF_TH * zoom };
    out.push({ villager: command.id, progress: p, x: foot.x - width / 2, y: foot.y - WORK_BAR_RISE_PX * zoom, width });
  }
  return out;
}

/** Draw `bar` into `g`: a dark frame with a light fill, readable at any zoom. */
function drawWorkBar(g: PIXI.Graphics, bar: WorkBar, zoom: number): void {
  const h = 2 * zoom;
  const edge = Math.max(1, zoom / 2);
  g.rect(bar.x - edge, bar.y - edge, bar.width + 2 * edge, h + 2 * edge).fill({ color: 0x1a140c, alpha: 0.8 });
  g.rect(bar.x, bar.y, bar.width * bar.progress, h).fill(0xe8d27a);
}

const LOAD_COLOURS: Record<LoadShape, { fill: number; edge: number }> = {
  logs: { fill: 0x8a5a2b, edge: 0x4a2e14 },
  rock: { fill: 0x9a9a92, edge: 0x55554f },
  sack: { fill: 0xd8c08a, edge: 0x7a6236 },
  crate: { fill: 0xb07a3c, edge: 0x5a3a18 },
};

/** Draw `load` into `g`: a small dark-edged shape readable at any zoom. */
function drawLoad(g: PIXI.Graphics, load: CarriedGood, zoom: number): void {
  const { fill, edge } = LOAD_COLOURS[load.shape];
  const u = zoom;
  const { x, y } = load;
  switch (load.shape) {
    case 'logs':
      for (let k = 0; k < 3; k++) {
        const ly = y - 3 * u + k * 2.5 * u;
        g.roundRect(x - 5 * u, ly, 10 * u, 2.5 * u, u);
        g.fill(fill).stroke({ color: edge, width: Math.max(1, u / 2) });
        g.circle(x + 5 * u, ly + 1.25 * u, 1.1 * u).fill(0xd9b77e);
      }
      break;
    case 'rock':
      g.poly([x - 4 * u, y + 2 * u, x - 3 * u, y - 2 * u, x + u, y - 3 * u, x + 4 * u, y - u, x + 3 * u, y + 2 * u]);
      g.fill(fill).stroke({ color: edge, width: Math.max(1, u / 2) });
      break;
    case 'sack':
      g.circle(x, y, 3.5 * u)
        .fill(fill)
        .stroke({ color: edge, width: Math.max(1, u / 2) });
      g.rect(x - u, y - 4.5 * u, 2 * u, 1.5 * u).fill(edge);
      break;
    case 'crate':
      g.rect(x - 3.5 * u, y - 3.5 * u, 7 * u, 7 * u)
        .fill(fill)
        .stroke({ color: edge, width: Math.max(1, u / 2) });
      g.moveTo(x - 3.5 * u, y - 3.5 * u)
        .lineTo(x + 3.5 * u, y + 3.5 * u)
        .stroke({ color: edge, width: Math.max(1, u / 2) });
      break;
  }
}

/** One flame tongue: a triangle `height` px tall, `width` px wide at its
 *  base (x, y), in `colour`. */
export interface Flame {
  x: number;
  y: number;
  width: number;
  height: number;
  colour: number;
}

const FLAME_COLOURS = [0xc8361e, 0xf07a1e, 0xffd04a];

/** Deterministic hash of an emitter key, for per-tile flicker phase. */
function phaseOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return ((h >>> 0) % 1000) / 1000;
}

/** The flames of every fire emitter at `timeMs`: three tongues per tile
 *  (outer red, middle orange, inner yellow) whose heights flicker. */
export function flameShapes(emitters: ReadonlyArray<Emitter>, timeMs: number, zoom: number): Flame[] {
  const out: Flame[] = [];
  const t = timeMs / 1000;
  for (const e of emitters) {
    const phase = phaseOf(e.key) * Math.PI * 2;
    for (let k = -1; k <= 1; k++) {
      for (let layer = 0; layer < FLAME_COLOURS.length; layer++) {
        const flicker = 0.75 + 0.25 * Math.sin(t * (9 + layer * 3 + k) + phase + k * 1.7);
        const base = (14 - layer * 4 - Math.abs(k) * 3) * zoom;
        out.push({
          x: e.x + k * 7 * zoom,
          y: e.y + (Math.abs(k) === 1 ? -zoom : 0),
          width: (8 - layer * 2) * zoom,
          height: Math.max(zoom, base * flicker),
          colour: FLAME_COLOURS[layer],
        });
      }
    }
  }
  return out;
}

/** Manifest keys of the effect art (assets/manifest.d/crops-fire-smoke.json). */
export const FIRE_ART = 'effect/fire';
export const SMOKE_ART = 'effect/smoke';

/** A looping flame sprite on every fire emitter, its foot on the tile centre;
 *  each tile starts its loop at its own phase so a blaze does not flicker in
 *  step. Empty without fire art (the drawn flames stand in). */
export function fireSprites(
  entry: AssetEntry | null,
  emitters: ReadonlyArray<Emitter>,
  timeMs: number,
): EffectSprite[] {
  const burn = entry?.frameData.animations?.burn;
  if (!entry || !burn) return [];
  const n = Math.max(1, burn.framesPerDirection);
  const loopMs = (n * 1000) / burn.fps;
  return emitters.map((e) => {
    const t = timeMs + phaseOf(e.key) * loopMs;
    return {
      gameId: FIRE_ART,
      x: e.x,
      y: e.y,
      frame: stripFrame(entry, Math.floor((t / 1000) * burn.fps) % n),
      anchor: entry.anchor,
      alpha: 1,
    };
  });
}

/** A smoke sprite on every live puff, at the puff, showing the frame of the
 *  puff's own life (born small and dense, swelling, thinning away). Empty
 *  without smoke art (the drawn puffs stand in). */
export function smokeSprites(entry: AssetEntry | null, field: SmokeField, tint = 0xffffff): EffectSprite[] {
  if (!entry || !entry.frameData.animations?.puff) return [];
  const n = Math.max(1, entry.frameData.frameCount);
  const out: EffectSprite[] = [];
  field.forEachLive((p, life) => {
    out.push({
      gameId: SMOKE_ART,
      x: p.x,
      y: p.y,
      frame: stripFrame(entry, Math.floor(life * n)),
      anchor: entry.anchor,
      alpha: puffAlpha(life),
      tint,
    });
  });
  return out;
}

/** Colour of the drawn stand-in puffs: pale grey, like the art. */
const SMOKE_COLOUR = 0xcfcfcf;
/** Above every entity (entity depth is far below this). */
const EFFECTS_Z = Number.MAX_SAFE_INTEGER;

/** Draws chimney smoke and fire inside the world container, above entities. */
export class EffectsSystem implements RendererSystem {
  readonly name = 'effects';
  readonly smoke = new SmokeField(0x5a0e);
  private graphics: PIXI.Graphics | null = null;
  /** Effect art sprites (fire, smoke), above the drawn fallback. */
  private layer: PIXI.Container | null = null;
  private readonly sprites: PIXI.Sprite[] = [];
  private readonly painter = new EffectPainter();
  private readonly campfireSprite = new CampfireSprite();
  private timeMs = 0;
  private chimneys = 0;
  private flames = 0;
  /** The campfire's part of the debug line; empty when it is off screen. */
  private campfire = '';
  private loads = 0;
  /** Pooled Graphics, one per carried load on screen. */
  private readonly loadGraphics: PIXI.Graphics[] = [];
  private readonly glide = walkGlide();

  constructor(private readonly source: RenderStateSource) {}

  onInit(ctx: RendererContext): void {
    this.graphics = new PIXI.Graphics();
    this.graphics.eventMode = 'none';
    this.graphics.zIndex = EFFECTS_Z;
    ctx.worldContainer.addChild(this.graphics);
    this.layer = new PIXI.Container();
    this.layer.eventMode = 'none';
    this.layer.zIndex = EFFECTS_Z;
    ctx.worldContainer.addChild(this.layer);
  }

  /** The art entry for `gameId` when its texture is loaded, else null. */
  private loaded(ctx: RendererContext, gameId: string): AssetEntry | null {
    if (!ctx.artReady || !ctx.art) return null;
    return ctx.art.textureSync(gameId) ? ctx.art.entry(gameId) : null;
  }

  /** Show exactly `list`, reusing pooled sprites, scaled by the camera zoom. */
  private drawSprites(ctx: RendererContext, list: EffectSprite[], zoom: number): void {
    const layer = this.layer!;
    while (this.sprites.length < list.length) {
      const s = new PIXI.Sprite();
      s.eventMode = 'none';
      this.sprites.push(s);
      layer.addChild(s);
    }
    this.sprites.forEach((sprite, i) => {
      this.painter.place(ctx, sprite, list[i], zoom);
    });
  }

  /** Each carried load in its own Graphics at its carrier's depth, following
   *  the carrier's glide (a twin of frame-render's: same duration and clock,
   *  so the load stays on the walking sprite). */
  private drawLoads(ctx: RendererContext, s: SimRenderState, commands: DrawCommand[], zoom: number): void {
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    // Track every villager, not only carriers: a carrier's glide began before
    // it picked up its load, and the twin must be mid-glide where the sprite is.
    const glided = new Map<number, DrawCommand>();
    const gliding = new Set<string>();
    for (const cmd of commands) {
      if (cmd.entityKind !== 'villager' || cmd.id === undefined) continue;
      gliding.add(cmd.key);
      const p = this.glide.at(cmd.key, cmd.tx, cmd.ty, now, cmd.stepTicks);
      glided.set(cmd.id, p.x !== cmd.tx || p.y !== cmd.ty ? glideCommand(cmd, p.x, p.y, zoom) : cmd);
    }
    this.glide.prune(gliding);
    const loads = carriedGoods(s, commands, zoom, (cmd) => glided.get(cmd.id!) ?? cmd);
    this.loads = loads.length;
    // Work bars ride over everything in the effects layer: a worker inside or
    // behind its workshop still shows its work advancing.
    for (const bar of workBars(s, commands, zoom, (cmd) => glided.get(cmd.id!) ?? cmd))
      drawWorkBar(this.graphics!, bar, zoom);
    while (this.loadGraphics.length < loads.length) {
      const lg = new PIXI.Graphics();
      lg.eventMode = 'none';
      this.loadGraphics.push(lg);
      ctx.worldContainer.addChild(lg);
    }
    this.loadGraphics.forEach((lg, i) => {
      const load = loads[i];
      lg.visible = load !== undefined;
      lg.clear();
      if (!load) return;
      lg.zIndex = load.zIndex;
      drawLoad(lg, load, zoom);
    });
  }

  onFrame(ctx: RendererContext, commands: DrawCommand[]): void {
    const g = this.graphics;
    const s = this.source.latest;
    if (!g || !s) return;
    const dt = ctx.app.ticker.deltaMS;
    this.timeMs += dt;
    const zoom = ctx.camera.state.zoom;
    const chimneys = chimneyEmitters(s, commands, zoom, ctx.artReady ? ctx.art : null);
    const campfire = campfireEmitters(s, commands, zoom);
    const blazes = fireEmitters(s, commands, zoom);
    this.chimneys = chimneys.length;
    this.flames = blazes.length;
    this.campfire = campfire.pit.length > 0 ? `, campfire ${s.camp!.fireState}` : '';
    const view = smokeView(ctx.camera.state, ctx.screenW, ctx.screenH);
    const smoking = [...chimneys, ...campfire.smoke];
    this.smoke.at(s.tickCount);
    this.smoke.update(smoking, s.wind, dt, zoom, view);
    publishSmoke(this.smoke, smoking, zoom);
    g.clear();
    this.drawLoads(ctx, s, commands, zoom);
    // PixelLab art when it is loaded; the drawn shapes only stand in without it.
    const fireArt = this.loaded(ctx, FIRE_ART);
    const smokeArt = this.loaded(ctx, SMOKE_ART);
    if (!fireArt) {
      for (const f of flameShapes([...blazes, ...campfire.fire], this.timeMs, zoom)) {
        g.poly([f.x - f.width / 2, f.y, f.x + f.width / 2, f.y, f.x, f.y - f.height]);
        g.fill({ color: f.colour, alpha: 0.9 });
      }
    }
    if (!smokeArt) {
      this.smoke.forEachLive((p, life) => {
        g.circle(p.x, p.y, p.size * (1 + life * 1.5));
        g.fill({ color: SMOKE_COLOUR, alpha: puffAlpha(life) });
      });
    }
    const pit = pitSprite(s, campfire.pit, (gameId) => this.loaded(ctx, gameId));
    this.campfireSprite.draw(
      ctx,
      this.painter,
      s,
      { pit, flame: fireSprites(fireArt, campfire.fire, this.timeMs)[0] },
      zoom,
    );
    // Fire first, smoke over it.
    this.drawSprites(
      ctx,
      [
        ...fireSprites(fireArt, blazes, this.timeMs),
        ...smokeSprites(smokeArt, this.smoke, smokeTint(ctx.ground?.snowCover ?? 0)),
      ],
      zoom,
    );
  }

  onOverlay(): string[] {
    if (!this.source.latest) return [];
    return [
      `effects: ${this.chimneys} chimneys smoking (${this.smoke.active} puffs), ${this.flames} tiles burning${this.campfire}, ${this.loads} loads carried`,
    ];
  }

  onDestroy(): void {
    this.graphics?.destroy();
    this.graphics = null;
    this.painter.destroy();
    this.campfireSprite.destroy();
    this.layer?.destroy({ children: true });
    this.layer = null;
    this.sprites.length = 0;
    for (const lg of this.loadGraphics) lg.destroy();
    this.loadGraphics.length = 0;
  }
}
