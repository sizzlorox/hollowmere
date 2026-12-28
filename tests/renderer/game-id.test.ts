import { describe, it, expect } from 'vitest';
import {
  gameIdOf,
  resolveGameId,
  entitySubject,
  entityGameId,
  animalAnimation,
  PlaceholderTally,
  StandInTally,
  villagerVariant,
  VILLAGER_OUTFITS,
  CHILD_MAX_YEARS,
  ELDER_MIN_YEARS,
  SICK_HEALTH,
  type ArtSubject,
} from '../../src/renderer/game-id.js';
import { computeVisibleFrame, type PlaceEntity } from '../../src/renderer/frame.js';
import type { AssetEntry } from '../../src/renderer/art.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { ANIMAL_BEHAVIOURS } from '../../src/sim/animals.js';

const has = (...keys: string[]) => {
  const set = new Set(keys);
  return (k: string) => set.has(k);
};

describe('gameIdOf: the manifest key convention', () => {
  const cases: Array<[ArtSubject, string]> = [
    [{ kind: 'terrain', type: 'grass', season: 'Autumn' }, 'terrain/grass/Autumn'],
    [
      { kind: 'building', type: 'woodenHouse', stage: 'active', season: 'Winter' },
      'building/woodenHouse/active/Winter',
    ],
    [{ kind: 'tree', species: 'pine', stage: 'old', season: 'Spring' }, 'tree/pine/old/Spring'],
    [{ kind: 'character', variant: 'villager_base' }, 'character/villager_base'],
    [{ kind: 'animation', variant: 'villager_base', action: 'chop' }, 'animation/villager_base/chop'],
    [{ kind: 'animal', species: 'deer', action: 'flee' }, 'animal/deer/flee'],
    [{ kind: 'crop', crop: 'grain', stage: 'ripe' }, 'crop/grain/ripe'],
  ];
  for (const [subject, key] of cases) {
    it(`${subject.kind} -> ${key}`, () => expect(gameIdOf(subject)).toBe(key));
  }
});

describe('resolveGameId: fallbacks', () => {
  it('returns the exact key when the manifest has it', () => {
    const s: ArtSubject = { kind: 'terrain', type: 'grass', season: 'Winter' };
    expect(resolveGameId(has('terrain/grass/Winter', 'terrain/grass/Summer'), s)).toBe('terrain/grass/Winter');
  });

  it('a missing season falls back to Summer', () => {
    const s: ArtSubject = { kind: 'building', type: 'tent', stage: 'active', season: 'Autumn' };
    expect(resolveGameId(has('building/tent/active/Summer'), s)).toBe('building/tent/active/Summer');
  });

  it('a missing stage falls back to the nearest stage that exists', () => {
    const keys = has('tree/pine/sapling/Summer', 'tree/pine/old/Summer');
    // young is one step from sapling and two from old
    expect(resolveGameId(keys, { kind: 'tree', species: 'pine', stage: 'young', season: 'Summer' })).toBe(
      'tree/pine/sapling/Summer',
    );
    // ancient is one step from old
    expect(resolveGameId(keys, { kind: 'tree', species: 'pine', stage: 'ancient', season: 'Summer' })).toBe(
      'tree/pine/old/Summer',
    );
  });

  it('nearest stage keeps the requested season before falling back to Summer', () => {
    const keys = has('tree/pine/mature/Winter', 'tree/pine/young/Summer');
    expect(resolveGameId(keys, { kind: 'tree', species: 'pine', stage: 'old', season: 'Winter' })).toBe(
      'tree/pine/mature/Winter',
    );
  });

  it('a damaged building borrows the active art; a pegged-out site never shows a finished building', () => {
    const keys = has('building/woodenHouse/active/Summer');
    expect(resolveGameId(keys, { kind: 'building', type: 'woodenHouse', stage: 'damaged', season: 'Summer' })).toBe(
      'building/woodenHouse/active/Summer',
    );
    expect(
      resolveGameId(keys, { kind: 'building', type: 'woodenHouse', stage: 'planned', season: 'Summer' }),
    ).toBeNull();
  });

  it('a missing animation falls back to the static character, then to the placeholder', () => {
    const s: ArtSubject = { kind: 'animation', variant: 'villager_base', action: 'fish' };
    expect(resolveGameId(has('character/villager_base'), s)).toBe('character/villager_base');
    expect(resolveGameId(has(), s)).toBeNull();
  });

  it('a missing animal action falls back to idle', () => {
    const s: ArtSubject = { kind: 'animal', species: 'deer', action: 'flee' };
    expect(resolveGameId(has('animal/deer/idle'), s)).toBe('animal/deer/idle');
  });

  it('a missing key resolves to null (placeholder)', () => {
    expect(resolveGameId(has('terrain/grass/Summer'), { kind: 'terrain', type: 'stone', season: 'Summer' })).toBeNull();
    expect(
      resolveGameId(has('building/tent/active/Summer'), {
        kind: 'building',
        type: 'mill',
        stage: 'active',
        season: 'Summer',
      }),
    ).toBeNull();
  });
});

describe('entitySubject', () => {
  const base: PlaceEntity = { id: 1, kind: 'villager', tx: 0, ty: 0, season: 'Summer', direction: 0, action: 'idle' };

  it('a villager asks for its animation; a child asks for the child variant', () => {
    expect(gameIdOf(entitySubject(base, 'walk'))).toBe('animation/villager_base/walk');
    expect(gameIdOf(entitySubject({ ...base, child: true }, 'idle'))).toBe('animation/villager_child/idle');
  });

  it('a villager with age, sex and health asks for its variant', () => {
    const adult = { ...base, id: 4, sex: 'female', ageYears: 30, health: 1 };
    expect(gameIdOf(entitySubject({ ...adult, ageYears: 70 }, 'walk'))).toBe('animation/villager_elder/walk');
    expect(gameIdOf(entitySubject({ ...adult, health: 0.1 }, 'idle'))).toBe('animation/villager_sick/idle');
    expect(gameIdOf(entitySubject({ ...adult, ageYears: 6 }, 'idle'))).toBe('animation/villager_child/idle');
    expect(VILLAGER_OUTFITS.female.map((v) => `animation/${v}/walk`)).toContain(gameIdOf(entitySubject(adult, 'walk')));
  });
});

describe('villagerVariant', () => {
  const adult = { id: 7, sex: 'male', ageYears: 30, health: 1 };

  it('children are the child variant by age or flag, whatever their sex or health', () => {
    expect(villagerVariant({ ...adult, ageYears: CHILD_MAX_YEARS - 0.01 })).toBe('villager_child');
    expect(villagerVariant({ ...adult, ageYears: 0, sex: 'female', health: 0.05 })).toBe('villager_child');
    expect(villagerVariant({ id: 3, child: true })).toBe('villager_child');
    expect(villagerVariant({ ...adult, ageYears: CHILD_MAX_YEARS })).not.toBe('villager_child');
  });

  it('elders from elderMinYears, adults below it', () => {
    expect(villagerVariant({ ...adult, ageYears: ELDER_MIN_YEARS })).toBe('villager_elder');
    expect(villagerVariant({ ...adult, ageYears: 79, sex: 'female' })).toBe('villager_elder');
    expect(villagerVariant({ ...adult, ageYears: ELDER_MIN_YEARS - 0.01 })).not.toBe('villager_elder');
  });

  it('sick below SICK_HEALTH, for adults and elders; at the threshold they are well', () => {
    expect(villagerVariant({ ...adult, health: SICK_HEALTH - 0.01 })).toBe('villager_sick');
    expect(villagerVariant({ ...adult, ageYears: 70, health: 0.1 })).toBe('villager_sick');
    expect(villagerVariant({ ...adult, health: SICK_HEALTH })).not.toBe('villager_sick');
  });

  it('adults wear an outfit of their sex, stable per villager, and every outfit is worn', () => {
    for (const sex of ['male', 'female'] as const) {
      const worn = new Set<string>();
      for (let id = 0; id < 40; id++) {
        const v = villagerVariant({ ...adult, id, sex });
        expect(VILLAGER_OUTFITS[sex]).toContain(v);
        expect(villagerVariant({ ...adult, id, sex })).toBe(v);
        worn.add(v);
      }
      expect([...worn].sort()).toEqual([...VILLAGER_OUTFITS[sex]].sort());
    }
    // No outfit is shared between the sexes, so a man and a woman never look alike.
    const female: readonly string[] = VILLAGER_OUTFITS.female;
    expect(VILLAGER_OUTFITS.male.filter((v) => female.includes(v))).toEqual([]);
  });

  it('outfits do not follow id parity: founders alternate sex by id, and each sex still wears both', () => {
    // Seed 42's founders: ids 1..8, odd ids men, even ids women (worker render state).
    for (const [sex, ids] of [
      ['male', [1, 3, 5, 7]],
      ['female', [2, 4, 6, 8]],
    ] as const) {
      const worn = new Set(ids.map((id) => villagerVariant({ ...adult, id, sex })));
      expect(worn.size).toBe(VILLAGER_OUTFITS[sex].length);
    }
  });

  it('a villager with no look data is the base villager', () => {
    expect(villagerVariant({ id: 1 })).toBe('villager_base');
  });

  it('a variant without the action uses its own idle before borrowing the base action', () => {
    const s: ArtSubject = { kind: 'animation', variant: 'villager_child', action: 'chop' };
    expect(resolveGameId(has('animation/villager_base/chop', 'animation/villager_child/idle'), s)).toBe(
      'animation/villager_child/idle',
    );
    expect(resolveGameId(has('animation/villager_base/chop'), s)).toBe('animation/villager_base/chop');
    expect(resolveGameId(has('character/villager_base'), s)).toBe('character/villager_base');
  });
});

describe('entitySubject of other kinds', () => {
  const base: PlaceEntity = { id: 1, kind: 'villager', tx: 0, ty: 0, season: 'Summer', direction: 0, action: 'idle' };

  it('a tree with no species is drawn as a pine (the sim does not model species yet)', () => {
    const tree: PlaceEntity = { ...base, kind: 'tree', stage: 'mature', season: 'Autumn', action: '' };
    expect(gameIdOf(entitySubject(tree, ''))).toBe('tree/pine/mature/Autumn');
  });

  it('a building and an animal use their type, stage and action', () => {
    const b: PlaceEntity = { ...base, kind: 'building', buildingType: 'tent', stage: 'active', action: '' };
    expect(gameIdOf(entitySubject(b, ''))).toBe('building/tent/active/Summer');
    const a: PlaceEntity = { ...base, kind: 'animal', species: 'deer', action: 'wander' };
    expect(gameIdOf(entitySubject(a, 'wander'))).toBe('animal/deer/wander');
  });

  it('an animal walks while it wanders or flees and stands idle while it feeds, breeds or rests', () => {
    expect(ANIMAL_BEHAVIOURS.map((b) => [b, animalAnimation(b)])).toEqual([
      ['wander', 'walk'],
      ['feed', 'idle'],
      ['flee', 'walk'],
      ['breed', 'idle'],
      ['rest', 'idle'],
    ]);
    expect(animalAnimation('')).toBe('idle');
    expect(animalAnimation('something-new')).toBe('idle');
  });

  it('a field tile asks for crop/<crop>/<stage>; a fallow field for crop/fallow', () => {
    const f: PlaceEntity = { ...base, kind: 'field', crop: 'grain', stage: 'growing', action: '' };
    expect(gameIdOf(entitySubject(f, ''))).toBe('crop/grain/growing');
    expect(gameIdOf(entitySubject({ ...f, crop: undefined, stage: 'fallow' }, ''))).toBe('crop/fallow');
  });

  it('a fallow field never borrows a growing crop, and a missing crop stage takes the nearest', () => {
    const keys = has('crop/grain/ripe', 'crop/grain/sown');
    const fallow: PlaceEntity = { ...base, kind: 'field', stage: 'fallow', action: '' };
    expect(resolveGameId(keys, entitySubject(fallow, ''))).toBeNull();
    const growing: PlaceEntity = { ...fallow, crop: 'grain', stage: 'growing' };
    expect(resolveGameId(keys, entitySubject(growing, ''))).toBe('crop/grain/ripe');
  });

  it('entityGameId is the exact key of an entity (villagers default to idle)', () => {
    expect(entityGameId(base)).toBe('animation/villager_base/idle');
    expect(entityGameId({ ...base, kind: 'field', crop: 'grain', stage: 'ripe', action: '' })).toBe('crop/grain/ripe');
  });
});

describe('PlaceholderTally', () => {
  it('counts placeholder draws per frame and publishes them on the target', () => {
    const target: Record<string, unknown> = {};
    const tally = new PlaceholderTally();
    tally.begin();
    tally.hit('building/well/active/Summer');
    tally.hit('building/well/active/Summer');
    tally.publish(target);
    expect(target.placeholderCount).toBe(2);
    tally.begin(); // a new frame starts from zero
    tally.hit('tree/oak/mature/Summer');
    tally.publish(target);
    expect(target.placeholderCount).toBe(1);
  });

  it('publishes which keys fell back to the placeholder in the last frame, with counts', () => {
    const target: Record<string, unknown> = {};
    const tally = new PlaceholderTally();
    tally.begin();
    tally.hit('building/well/active/Summer');
    tally.hit('tree/oak/mature/Summer');
    tally.hit('building/well/active/Summer');
    tally.publish(target);
    const keys = target.placeholderKeys as () => Record<string, number>;
    expect(keys()).toEqual({ 'building/well/active/Summer': 2, 'tree/oak/mature/Summer': 1 });
    // A frame in progress does not show until it is published.
    tally.begin();
    tally.hit('crop/grain/ripe');
    expect(keys()).toEqual({ 'building/well/active/Summer': 2, 'tree/oak/mature/Summer': 1 });
    tally.publish(target);
    expect((target.placeholderKeys as () => Record<string, number>)()).toEqual({ 'crop/grain/ripe': 1 });
  });
});

describe('StandInTally', () => {
  const art = {
    entry: (k: string) =>
      k === 'building/smithy/ruin/Summer'
        ? ({ standIn: true, standInReason: 'pixel tools edit' } as unknown as AssetEntry)
        : k === 'terrain/grass/Summer'
          ? ({} as AssetEntry)
          : null,
  };

  it('counts only frames whose manifest entry is a stand-in, under its own name', () => {
    const target: Record<string, unknown> = { placeholderCount: 7 };
    const tally = new StandInTally();
    tally.begin();
    tally.drew(art, 'building/smithy/ruin/Summer');
    tally.drew(art, 'building/smithy/ruin/Summer');
    tally.drew(art, 'terrain/grass/Summer');
    tally.drew(art, 'no/such/key');
    tally.publish(target);
    expect(target.standInCount).toBe(2);
    expect(target.placeholderCount).toBe(7); // a separate count, not mixed in
    tally.begin();
    tally.drew(art, 'terrain/grass/Summer');
    tally.publish(target);
    expect(target.standInCount).toBe(0);
  });

  it('publishes which stand-in keys the last frame drew, with counts, and no real art', () => {
    const target: Record<string, unknown> = {};
    const tally = new StandInTally();
    tally.begin();
    tally.drew(art, 'building/smithy/ruin/Summer');
    tally.drew(art, 'terrain/grass/Summer');
    tally.drew(art, 'building/smithy/ruin/Summer');
    tally.publish(target);
    expect((target.standInKeys as () => Record<string, number>)()).toEqual({ 'building/smithy/ruin/Summer': 2 });
    tally.begin();
    tally.drew(art, 'terrain/grass/Summer');
    tally.publish(target);
    expect((target.standInKeys as () => Record<string, number>)()).toEqual({});
  });
});

describe('computeVisibleFrame with manifest art', () => {
  const world = generateWorld(42);
  const cx = Math.floor(world.width / 2);
  const cy = Math.floor(world.height / 2);
  const entry = (anchor: [number, number], w = 64, h = 32): AssetEntry => ({
    pixellab: { tool: 't', id: 'x', params: {} },
    file: 'f.png',
    anchor,
    frameData: { frameWidth: w, frameHeight: h, frameCount: 1, directions: 1, seasons: 1, animations: {} },
  });
  const assets: Record<string, AssetEntry> = {
    'terrain/grass/Summer': entry([32, 16]),
    'terrain/dirt/Summer': entry([32, 16]),
    'terrain/water/Summer': entry([32, 16]),
    'terrain/stone/Summer': entry([32, 16]),
    'building/tent/active/Summer': entry([32, 61], 64, 64),
  };
  const art = { entry: (k: string) => assets[k] ?? null };

  function frame(entities: PlaceEntity[], seasonIndex = 1) {
    return computeVisibleFrame({
      cameraX: cx,
      cameraY: cy,
      zoom: 1,
      world,
      entities,
      seasonIndex,
      artReady: true,
      art,
      screenW: 640,
      screenH: 480,
      selected: null,
      renderTime: 0,
    });
  }

  it('floors use the terrain key of the current season, with Summer as the fallback', () => {
    const floors = frame([], 3).commands.filter((c) => c.kind === 'floor');
    expect(floors.length).toBeGreaterThan(0);
    for (const c of floors) expect(c.texture).toMatch(/^terrain\/[a-z]+\/Summer$/);
  });

  it('an entity with art uses its manifest key and foot anchor; one without keeps its placeholder', () => {
    const tent: PlaceEntity = {
      id: 7,
      kind: 'building',
      tx: cx,
      ty: cy,
      season: 'Autumn',
      direction: 0,
      action: '',
      buildingType: 'tent',
      stage: 'active',
    };
    const mill: PlaceEntity = { ...tent, id: 8, buildingType: 'mill' };
    const cmds = frame([tent, mill]).commands.filter((c) => c.kind === 'entity');
    const t = cmds.find((c) => c.id === 7)!;
    const m = cmds.find((c) => c.id === 8)!;
    expect(t.texture).toBe('building/tent/active/Summer');
    // foot pixel (32, 61) lands on the tile centre, half a tile right/down of (x, y)
    expect(t.anchor).toEqual([0, 45]);
    expect(m.texture).toBe(m.placeholder);
  });
});
