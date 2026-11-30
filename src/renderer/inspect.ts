import type { RendererContext, RendererSystem } from './Renderer.js';
import type { ObserverUI } from '../ui/observer.js';
import { ANIMAL_ENTITY_ID_OFFSET, BUILDING_ENTITY_ID_OFFSET } from './sim-feed.js';

/** Click-to-inspect: a click on a villager selects it in the Observer UI
 *  inspector. The hit test uses the worker-provided villager positions
 *  (ctx.entities). Claims the click so the camera does not also select /
 *  follow the clicked tile. */
export class ClickToInspectSystem implements RendererSystem {
  readonly name = 'click-to-inspect';
  private readonly ui: ObserverUI;
  private downX = 0;
  private downY = 0;

  constructor(ui: ObserverUI) {
    this.ui = ui;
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
    if (dx * dx + dy * dy > 16) return false; // a drag, not a click

    const canvas = ctx.app.canvas;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const { tx, ty } = ctx.camera.toWorld(
      evt.clientX - rect.left,
      evt.clientY - rect.top,
    );
    const villagerHit = ctx.entities.find(
      (e) => e.kind === 'villager' && e.tx === tx && e.ty === ty,
    );
    if (villagerHit) {
      this.ui.selectVillager(villagerHit.id);
      return true; // claim: inspect the villager, do not select the tile
    }
    const buildingHit = ctx.entities.find(
      (e) => e.kind === 'building' && e.tx === tx && e.ty === ty,
    );
    if (buildingHit) {
      this.ui.selectBuilding(buildingHit.id - BUILDING_ENTITY_ID_OFFSET);
      return true; // claim: inspect the building, do not select the tile
    }
    const animalHit = ctx.entities.find(
      (e) => e.kind === 'animal' && e.tx === tx && e.ty === ty,
    );
    if (animalHit) {
      this.ui.selectAnimal(animalHit.id - ANIMAL_ENTITY_ID_OFFSET);
      return true; // claim: inspect the animal, do not select the tile
    }
    return false; // let the input system select / follow the tile
  }
}

/** Click-to-inspect for trees: a click on a tree tile selects the tree.
 *  Trees are not entities, so the hit test reads forest density from the
 *  world tile. Kept separate from ClickToInspectSystem because it needs the
 *  world, not ctx.entities. */
export class ClickToInspectTreeSystem implements RendererSystem {
  readonly name = 'click-to-inspect-tree';
  private readonly ui: ObserverUI;
  private downX = 0;
  private downY = 0;

  constructor(ui: ObserverUI) {
    this.ui = ui;
  }

  onInput(ctx: RendererContext, evt: PointerEvent): boolean {
    if (evt.type === 'pointerdown') {
      this.downX = evt.clientX;
      this.downY = evt.clientY;
      return false;
    }
    if (evt.type !== 'pointerup') return false;
    const dx = evt.clientX - this.downX;
    const dy = evt.clientY - this.downY;
    if (dx * dx + dy * dy > 16) return false;
    const canvas = ctx.app.canvas;
    if (!canvas) return false;
    const rect = canvas.getBoundingClientRect();
    const { tx, ty } = ctx.camera.toWorld(
      evt.clientX - rect.left,
      evt.clientY - rect.top,
    );
    const tile = ctx.world.getTile(tx, ty);
    if (tile && tile.forestDensity > 0.3) {
      this.ui.selectTree(tx, ty);
      return true;
    }
    return false;
  }
}
