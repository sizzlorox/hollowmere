/**
 * The founders' campfire is the hearth of whoever camps: it burns while anyone
 * lives in a tent, then glows as embers for some hours, then lies cold. Drives
 * a real town from day 1 through its last struck tent, and through the
 * migrants who pitch tents again a month later.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import simData from '../../data/sim.json';
import { Building, buildingType } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Settlement, type WorldState } from '../../src/sim/settlement.js';
import { campfireState } from '../../src/sim/systems/campfire.js';
import { Villager } from '../../src/sim/villager.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { init, tick } from '../../src/worker/index.js';
import { jsonSerialize } from '../../src/worker/save.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';

const EMBER_TICKS = simData.campfire.emberHours * 60;
/** Seed 42 strikes its last tent on day 129 and pitches again on day 150. */
const GIVE_UP = 170 * TICKS_PER_DAY;

interface Phase {
  state: string;
  from: number;
  /** Tents standing when the phase began. */
  tents: number;
}

const copy = (s: WorldState): WorldState => JSON.parse(jsonSerialize(s)) as WorldState;
const camp = () => renderState({ trees: false }).camp!;

describe('seed 42 from day 1: the campfire goes out once the camp is struck', () => {
  const phases: Phase[] = [];
  /** Hours at which the fire and the tents disagreed. */
  const wrong: string[] = [];
  /** Villagers sent to a camp spot while the pit was cold. */
  const atColdPit: string[] = [];
  let inEmbers: WorldState;
  let whenCold: WorldState;

  beforeAll(() => {
    init(42);
    const town = ww.settlement!;
    const spots = new Set(town.campPlan!.spots.map((s) => `${s.x},${s.y}`));
    for (let t = 0; t < GIVE_UP && phases.length < 4; t++) {
      const now = campfireState(town);
      if (phases.at(-1)?.state !== now) {
        // What the player sees changes with it.
        expect(camp().fireState).toBe(now);
        phases.push({ state: now, from: town.getTickCount(), tents: camp().tents.length });
      }
      if (t % 60 === 0) {
        const tents = town.getCampLayout()!.tents.length;
        if (tents > 0 !== (now === 'lit')) wrong.push(`tick ${t}: ${tents} tents, fire ${now}`);
        if (now === 'cold') {
          whenCold ??= copy(town.getState());
          for (const [, v] of town.world.query(Villager)) {
            if (!v.dead && spots.has(v.homeTile.join())) atColdPit.push(`tick ${t}: ${v.homeTile.join()}`);
          }
        }
        if (now === 'embers') inEmbers ??= copy(town.saveState());
      }
      tick();
    }
  }, 300_000);

  it('is lit, then embers, then a cold pit, and lit again only when tents are pitched again', () => {
    expect(phases.map((p) => p.state)).toEqual(['lit', 'embers', 'cold', 'lit']);
    expect(phases.map((p) => p.tents > 0)).toEqual([true, false, false, true]);
    expect(phases[1].from).toBeGreaterThan(TICKS_PER_DAY);
  });

  it('burns whenever a tent stands, and never without one', () => {
    expect(wrong).toEqual([]);
  });

  it('glows for the ember hours, no more', () => {
    expect(phases[2].from - phases[1].from).toBe(EMBER_TICKS);
  });

  it('nobody goes to the cold pit to sleep or warm up', () => {
    expect(atColdPit).toEqual([]);
  });

  it('a town saved in the embers goes cold on the same tick after loading', () => {
    const loaded = new Settlement(42, ww.currentWorld!);
    loaded.setState(inEmbers);
    expect(campfireState(loaded)).toBe('embers');
    while (loaded.getTickCount() < phases[2].from - 1) loaded.tick();
    expect(campfireState(loaded)).toBe('embers');
    loaded.tick();
    expect(campfireState(loaded)).toBe('cold');
  });

  it('a save from before the fire could go out loads with the pit already cold', () => {
    const { campfire: _, ...old } = whenCold as WorldState & { campfire?: unknown };
    const loaded = new Settlement(42, ww.currentWorld!);
    loaded.setState(old as WorldState);
    expect(campfireState(loaded)).toBe('cold');
    loaded.tick();
    expect(campfireState(loaded)).toBe('cold');
  });

  it.each([null, 5, {}, { outSince: -1 }, { outSince: 1.5 }, { outSince: '3' }])(
    'refuses a save with campfire %j',
    (campfire) => {
      const loaded = new Settlement(42, ww.currentWorld!);
      expect(() => loaded.setState({ ...whenCold, campfire } as unknown as WorldState)).toThrow(RangeError);
    },
  );
});

describe('a founding camp', () => {
  it('has its fire lit from the first tick, and an old save of it loads lit', () => {
    const town = new Settlement(7);
    expect(campfireState(town)).toBe('lit');
    town.tick();
    const { campfire: _, ...old } = town.getState() as WorldState & { campfire?: unknown };
    const loaded = new Settlement(7);
    loaded.setState(old as WorldState);
    expect(campfireState(loaded)).toBe('lit');
  });

  it('is lit again while a family camps out the rebuilding of its house in stone', () => {
    const town = new Settlement(42, generateWorld(42));
    const order = (typeId: string, x: number, verb = 'build'): boolean =>
      town.applyProject({
        decision: typeId,
        type: 'project',
        projectId: `${verb}-${typeId}`,
        buildingTypeId: typeId,
        site: { x: town.camp.x + x, y: town.camp.y },
        budgetSpent: 0,
        reasons: ['test'],
      });
    const tents = (): number => town.getCampLayout()!.tents.length;
    const tickOn = (ticks: number): void => {
      for (let t = 0; t < ticks; t++) town.tick();
    };
    // Two houses hold the eight founders; one alone does not.
    for (const x of [6, -6]) order('woodenHouse', x);
    for (const [, b] of town.world.query(Building)) if (b.typeId === 'woodenHouse') b.state = 'active';
    town.rebalanceHomes();
    tickOn(EMBER_TICKS + 1);
    expect([tents(), campfireState(town)]).toEqual([0, 'cold']);

    for (const [id, qty] of buildingType('stoneHouse').materials) town.economy.putBack(id, qty);
    expect(order('stoneHouse', 6, 'rebuild')).toBe(true);
    town.tick();
    expect(tents()).toBeGreaterThan(0);
    expect(campfireState(town)).toBe('lit');

    for (const [, b] of town.world.query(Building)) if (b.typeId === 'stoneHouse') b.state = 'active';
    tickOn(61); // The family goes home on the hour.
    expect([tents(), campfireState(town)]).toEqual([0, 'embers']);
  });

  it('is out in a town where nobody is left alive', () => {
    const town = new Settlement(7);
    town.tick();
    town.buildContext().applyKill(8);
    for (let t = 0; t <= EMBER_TICKS + 60; t++) town.tick();
    expect(town.getPopulation()).toBe(0);
    expect(campfireState(town)).toBe('cold');
  });
});
