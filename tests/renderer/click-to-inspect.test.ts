import { describe, it, expect, beforeAll, vi } from 'vitest';
import type { RendererContext } from '../../src/renderer/Renderer.js';
import type { PlaceEntity } from '../../src/renderer/frame.js';
import type { ObserverUI } from '../../src/ui/observer.js';
import type { SimRenderState } from '../../src/renderer/sim-feed.js';

// Minimal DOM shim: index.ts reads document.getElementById('app') at module
// scope, so document (with a fake #app) must exist before importing it.
const appEl = { id: 'app', appendChild: () => appEl, className: '', setAttribute: () => undefined };
Object.defineProperty(globalThis, 'document', {
  value: {
    getElementById: (id: string) => (id === 'app' ? appEl : null),
    createElement: () => appEl,
    body: { appendChild: () => appEl },
  },
  writable: true,
  configurable: true,
});

// ------ mock pixi.js so importing src/renderer/index.js resolves in Node ------

vi.mock('pixi.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('pixi.js')>();
  return {
    ...actual,
    Application: class {
      stage = new actual.Container();
      ticker = { add: () => {}, remove: () => {} };
      async init(): Promise<void> {
        return;
      }
      destroy(): void {
        return;
      }
    },
    Texture: class extends actual.Texture {
      static from(): typeof actual.Texture.prototype {
        return new actual.Texture();
      }
    },
  };
});

// Dynamic import (not static): index.ts runs document.getElementById('app')
// at module scope and throws without #app, so we import it here after the
// DOM and pixi mocks are installed. Same pattern as tests/renderer/bootstrap.test.ts.

let ClickToInspectSystem: new (ui: ObserverUI) => {
  readonly name: string;
  onInput(ctx: RendererContext, evt: PointerEvent): boolean;
};
let buildEntities: (state: SimRenderState, season: string) => PlaceEntity[];

beforeAll(async () => {
  ClickToInspectSystem = (await import('../../src/renderer/inspect.js')).ClickToInspectSystem;
  buildEntities = (await import('../../src/renderer/sim-feed.js')).buildEntities;
});

/** A minimal ObserverUI stand-in that records the selection calls the click
 *  systems make. The real ObserverUI.renderAll() touches the DOM, which we
 *  do not need here; this fake only records what the click system asked for. */
type FakeUI = {
  selectBuildingCalls: number[];
  selectVillagerCalls: number[];
  selectAnimalCalls: number[];
  selectBuilding: (id: number) => void;
  selectVillager: (id: number) => void;
  selectAnimal: (id: number) => void;
  renderAll: () => void;
};

function fakeUI(): FakeUI {
  const selectBuildingCalls: number[] = [];
  const selectVillagerCalls: number[] = [];
  const selectAnimalCalls: number[] = [];
  return {
    selectBuildingCalls,
    selectVillagerCalls,
    selectAnimalCalls,
    selectBuilding: (id: number) => selectBuildingCalls.push(id),
    selectVillager: (id: number) => selectVillagerCalls.push(id),
    selectAnimal: (id: number) => selectAnimalCalls.push(id),
    renderAll: () => {},
  };
}

function ctxWith(
  entities: PlaceEntity[],
  toWorld: { tx: number; ty: number },
): RendererContext {
  return {
    app: {
      canvas: {
        getBoundingClientRect: () => ({
          left: 0,
          top: 0,
          width: 960,
          height: 640,
        }),
      },
    },
    camera: {
      toWorld: () => toWorld,
    },
    entities,
  } as unknown as RendererContext;
}

function pointer(kind: 'pointerdown' | 'pointerup', x: number, y: number) {
  return { type: kind, clientX: x, clientY: y } as unknown as PointerEvent;
}

describe('ClickToInspectSystem: building hit test', () => {
  it('passes the building array index to selectBuilding, not the rendered entity id', () => {
    const ui = fakeUI();
    const system = new ClickToInspectSystem(ui as unknown as ObserverUI);

    // Building entity ids are 100000 + array index (see buildEntities).
    const buildingIdx = 3;
    const buildingId = 100000 + buildingIdx;
    const entities: PlaceEntity[] = [
      { id: 0, kind: 'villager', tx: 1, ty: 1, season: 'spring', direction: 0, action: 'idle' },
      {
        id: buildingId,
        kind: 'building',
        tx: 7,
        ty: 9,
        season: 'spring',
        direction: 0,
        action: '',
        buildingType: 'house',
        stage: 'active',
      },
    ];
    const ctx = ctxWith(entities, { tx: 7, ty: 9 });

    system.onInput(ctx, pointer('pointerdown', 100, 100));
    system.onInput(ctx, pointer('pointerup', 100, 100));

    // The bindings expect the array index (3), not the rendered entity id (100003).
    expect(ui.selectBuildingCalls).toEqual([buildingIdx]);
    expect(ui.selectBuildingCalls).not.toContain(buildingId);
  });

  it('still passes the villager id through unchanged when a villager is clicked', () => {
    const ui = fakeUI();
    const system = new ClickToInspectSystem(ui as unknown as ObserverUI);
    const entities: PlaceEntity[] = [
      { id: 5, kind: 'villager', tx: 2, ty: 3, season: 'spring', direction: 0, action: 'idle' },
    ];
    const ctx = ctxWith(entities, { tx: 2, ty: 3 });

    system.onInput(ctx, pointer('pointerdown', 50, 50));
    system.onInput(ctx, pointer('pointerup', 50, 50));

    expect(ui.selectVillagerCalls).toEqual([5]);
    expect(ui.selectBuildingCalls).toEqual([]);
  });
});
describe('ClickToInspectSystem: animal hit test', () => {
  it('selects the animal by species index when an animal entity is clicked', () => {
    const ui = fakeUI();
    const system = new ClickToInspectSystem(ui as unknown as ObserverUI);

    // Animal entity ids carry the renderer offset (see ANIMAL_ENTITY_ID_OFFSET);
    // selectAnimal receives the species index back after subtracting it.
    const speciesId = 1; // deer
    const animalId = 200000 + speciesId;
    const entities: PlaceEntity[] = [
      { id: 0, kind: 'villager', tx: 1, ty: 1, season: 'spring', direction: 0, action: 'idle' },
      { id: animalId, kind: 'animal', tx: 7, ty: 9, season: 'spring', direction: 0, action: '', species: 'deer' },
    ];
    const ctx = ctxWith(entities, { tx: 7, ty: 9 });

    system.onInput(ctx, pointer('pointerdown', 100, 100));
    system.onInput(ctx, pointer('pointerup', 100, 100));

    expect(ui.selectAnimalCalls).toEqual([speciesId]);
    expect(ui.selectVillagerCalls).toEqual([]);
    expect(ui.selectBuildingCalls).toEqual([]);
  });

  it('prefers the villager when a villager and an animal share a tile', () => {
    const ui = fakeUI();
    const system = new ClickToInspectSystem(ui as unknown as ObserverUI);

    const entities: PlaceEntity[] = [
      { id: 5, kind: 'villager', tx: 3, ty: 4, season: 'spring', direction: 0, action: 'idle' },
      { id: 200000 + 1, kind: 'animal', tx: 3, ty: 4, season: 'spring', direction: 0, action: '', species: 'rabbit' },
    ];
    const ctx = ctxWith(entities, { tx: 3, ty: 4 });

    system.onInput(ctx, pointer('pointerdown', 10, 10));
    system.onInput(ctx, pointer('pointerup', 10, 10));

    expect(ui.selectVillagerCalls).toEqual([5]);
    expect(ui.selectAnimalCalls).toEqual([]);
  });
});
describe('buildEntities: animal herd sprite-key uniqueness', () => {
  it('offsets animal entity ids so they cannot collide with villager ids on the same tile', () => {
    const state = {
      tickCount: 0,
      season: 0,
      year: 0,
      month: 0,
      dayOfMonth: 0,
      timeOfDay: 0,
      population: 1,
      food: 10,
      villagers: [
        { id: 1, name: 'Ada', sex: 'F', ageYears: 30, dead: false, x: 1, y: 0, action: 'idle', direction: 0 },
      ],
      buildings: [],
      animals: [
        { id: 1, species: 'deer', count: 5 }, // species 1 -> convention tile (1, 0), same as villager id 1
      ],
    } as SimRenderState;
    const season = 'summer';
    const entities = buildEntities(state, season);

    const byKey = new Map<string, number>();
    for (const e of entities) {
      const key = `${e.kind}:${e.tx}:${e.ty}:${e.id}`;
      if (byKey.has(key)) {
        throw new Error(`duplicate sprite key ${key}`);
      }
      byKey.set(key, e.id);
    }

    const animal = entities.find((e) => e.kind === 'animal');
    expect(animal).toBeDefined();
    // The herd id carries the renderer offset, so it cannot collide with a
    // villager genealogy id (which begins at 0).
    expect(animal!.id).toBe(200000 + 1);
    expect(animal!.tx).toBe(1);
    expect(animal!.ty).toBe(0);
  });
});
