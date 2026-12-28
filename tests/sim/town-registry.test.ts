/**
 * A new piece of town life plugs in from its own module (town-registry.ts),
 * with no edit to settlement.ts. The piece here is a wishing well: it uses
 * every hook a system can implement, registered as a real module would be.
 */
import { describe, expect, it } from 'vitest';
import { Building } from '../../src/sim/building.js';
import { Council, type CouncilDecision, type TownBoardKnowledge } from '../../src/sim/council.js';
import type { Entity } from '../../src/sim/ecs.js';
import {
  flagKey,
  MAX_OWN_FACTS,
  registerMindPieces,
  MIND_ACTIONS,
  MIND_GOALS,
  planMind,
  startFacts,
} from '../../src/sim/mind-tables.js';
import { interrupt, MindComponent } from '../../src/sim/mind.js';
import { Position } from '../../src/sim/position.js';
import { Settlement, type SimSystem, type WorldState } from '../../src/sim/settlement.js';
import { makeNeedsInput } from '../../src/sim/systems/needs.js';
import { registerTownSystem, TICK_ORDER, townSystems } from '../../src/sim/town-registry.js';
import { townStore } from '../../src/sim/town-store.js';
import type { MotiveCall, Staffing } from '../../src/sim/town-types.js';
import type { Town } from '../../src/sim/town.js';
import { NeedsComponent, Villager } from '../../src/sim/villager.js';
import { generateWorld } from '../../src/sim/worldgen.js';
import { buildingActivity } from '../../src/worker/building-activity.js';
import { jsonSerialize } from '../../src/worker/save.js';

const WISH = 'make a wish';
registerMindPieces({
  actions: [
    { id: WISH, cost: 1, isApplicable: (s) => !s.wished && s.hasCoin === true, apply: (s) => ({ ...s, wished: true }) },
  ],
  goals: [{ id: 'wish', facts: { wished: true }, isSatisfied: (s) => s.wished === true }],
  facts: { wished: { start: false, key: flagKey }, hasCoin: { start: false, key: flagKey } },
});

class WishingWell implements SimSystem {
  readonly name = 'wishing-well';
  wishes = 0;
  coins = new Set<Entity>();
  rousedAt: number[] = [];
  tile: [number, number] | null = null;
  private log: string[] = [];

  constructor(readonly town: Town) {}

  rouse(ctx: { tick: number }): void {
    this.rousedAt.push(ctx.tick);
  }
  motives({ entity, consider }: MotiveCall): void {
    if (this.coins.has(entity)) consider('wish', 'personal', undefined, 5);
  }
  mindFacts(entity: Entity): Record<string, unknown> {
    return { hasCoin: this.coins.has(entity) };
  }
  placeFor(_entity: Entity, actionId: string): [number, number] | null | undefined {
    return actionId === WISH ? this.tile : undefined;
  }
  needsInput(
    entity: Entity,
    _villager: Villager,
    input: { temperature: number; drank: boolean; slept: boolean },
  ): void {
    if (this.coins.has(entity)) Object.assign(input, { temperature: 99, drank: true, slept: true });
  }
  readonly projects = {
    'dig-wishing-well': {
      reorderWhileShort: 'food',
      capAt: 'farms' as const,
      apply: (_town: Town, { site }: CouncilDecision): boolean => {
        if (!site) return false;
        this.tile = [site.x, site.y];
        this.log.push('wishes: the council dug a well');
        return true;
      },
    },
  };
  board() {
    return { dead: 1234 };
  }
  drainEvents(): string[] {
    return this.log.splice(0);
  }
  readonly saved = {
    key: 'wishingWell',
    take: () => ({ wishes: this.wishes }),
    read: (value: unknown) => {
      const wishes = value === undefined ? 0 : (value as { wishes: unknown }).wishes;
      if (typeof wishes !== 'number') throw new RangeError('wishingWell.wishes must be a number');
      return () => void (this.wishes = wishes);
    },
  };
}

/** Which of the order probes ran this tick, in order. */
let ran: string[] = [];
const probe = (name: string, order: number): void =>
  registerTownSystem({ name, order, create: () => ({ name, onTick: () => void ran.push(name) }) });
// Registered back to front, as parallel steps' modules may load in any order.
probe('z-after-mind', TICK_ORDER.mind + 10);
probe('a-after-mind', TICK_ORDER.mind + 10);
probe('before-needs', TICK_ORDER.needs - 10);
registerTownSystem({ name: 'wishing-well', order: TICK_ORDER.civic + 10, create: (town) => new WishingWell(town) });
let offered = 0;
class Surveyor implements SimSystem {
  readonly name = 'surveyor';
}
registerTownSystem({ name: 'surveyor', order: 0, create: (town) => (offered++, town.map ? new Surveyor() : null) });

const map = generateWorld(42);
const well = (s: Settlement): WishingWell => s.systems.get(WishingWell);
const found = (): Settlement => new Settlement(42, map);
const dig = (site?: { x: number; y: number }): CouncilDecision =>
  ({ projectId: 'dig-wishing-well', type: 'project', site }) as unknown as CouncilDecision;

describe('town registry: a new piece plugs in without editing settlement.ts', () => {
  it('runs registered pieces by order, then name, whatever order they loaded in', () => {
    const s = found();
    ran = [];
    s.tick();
    expect(ran).toEqual(['before-needs', 'a-after-mind', 'z-after-mind']);
  });

  it('keeps the built-in systems in their tick order', () => {
    const names = townSystems().map((e) => e.name);
    const builtIn = [
      'genealogy-ageing',
      'food-spoilage',
      'food',
      'fire-map',
      'disasters-day',
      'year-flush',
      'harvest',
      'economy-tick',
      'trade-and-migration',
      'needs',
      'lifecycle',
      'jobs',
      'mind',
      'evening',
      'movement',
      'storage',
      'haul',
      'home-stocks',
      'construction',
      'civic',
      'tavern',
      'skills',
    ];
    expect(names.filter((n) => builtIn.includes(n))).toEqual(builtIn);
  });

  it('gives each town its own instance and skips one the town has no use for', () => {
    const [a, b] = [found(), found()];
    expect(well(a)).not.toBe(well(b));
    expect(a.systems.find(Surveyor)).toBeDefined();
    const before = offered;
    expect(new Settlement(42).systems.find(Surveyor)).toBeUndefined();
    expect(offered).toBe(before + 1);
  });

  it('refuses a second piece, action, goal or fact under a taken name', () => {
    expect(() => registerTownSystem({ name: 'food', order: 1, create: () => null })).toThrow(/already registered/);
    expect(() => registerTownSystem({ name: 'nowhere', order: NaN, create: () => null })).toThrow(RangeError);
    const [action] = MIND_ACTIONS;
    expect(() => registerMindPieces({ actions: [action] })).toThrow(/already registered/);
    expect(() => registerMindPieces({ goals: [MIND_GOALS.eat] })).toThrow(/already registered/);
    expect(() => registerMindPieces({ facts: { wished: { start: 0, key: flagKey } } })).toThrow(/already registered/);
  });

  it("refuses more facts than a plan's memo key can tell apart, and keeps none of them", () => {
    // The facts registered already (wished, hasCoin and the systems' own) count too.
    const facts = Object.fromEntries(
      Array.from({ length: MAX_OWN_FACTS }, (_, i) => [`spare${i}`, { start: false, key: flagKey }]),
    );
    expect(() => registerMindPieces({ facts })).toThrow(/has room for 12/);
    expect(Object.keys(startFacts())).toContain('wished');
    expect(Object.keys(startFacts())).not.toContain('spare0');
  });
});

describe('town registry: what a piece can hook into', () => {
  it('sends a villager to its place for its own reason', () => {
    const s = found();
    const [entity, , mind, pos] = [...s.world.query(Villager, MindComponent, Position)][0];
    const goal = { x: pos.x + 3, y: pos.y };
    expect(map.getTile(goal.x, goal.y)?.terrain).not.toBe('water');
    expect(s.applyProject(dig(goal))).toBe(true);
    for (let i = 0; i < 12 * 60; i++) s.tick(); // broad daylight
    well(s).coins.add(entity);
    interrupt(mind);
    s.tick();
    expect(mind.currentGoalId).toBe('wish');
    expect(mind.currentPlan.map((step) => step.actionId)).toEqual([WISH]);
    const walk = [];
    for (let i = 0; i < 40 && (pos.x !== goal.x || pos.y !== goal.y); i++) {
      s.tick();
      walk.push([pos.x, pos.y]);
    }
    expect([pos.x, pos.y], `walked ${JSON.stringify(walk)}`).toEqual([goal.x, goal.y]);
    expect(well(s).rousedAt).toHaveLength(s.getTickCount());
  });

  it('plans afresh when only its own facts differ (the plan memo reads them)', () => {
    const plan = (hasCoin: boolean) => planMind({ at: 'away', hasCoin, wished: false }, MIND_GOALS.wish, MIND_ACTIONS);
    expect(plan(false)).toBeNull();
    expect(plan(true)?.steps).toEqual([{ actionId: WISH }]);
    expect(plan(false)).toBeNull();
  });

  it('changes what one villager feels, and nobody after them', () => {
    const s = found();
    for (let i = 0; i < 9 * 60 + 30; i++) s.tick();
    const [first, second] = [...s.world.query(Villager, NeedsComponent)];
    const input = ([entity, villager, needs]: typeof first) => ({
      ...makeNeedsInput(s, entity, villager, needs, null, s.households.homes()),
    });
    const plain = input(second);
    expect(plain).toMatchObject({ slept: false });
    well(s).coins.add(first[0]);
    expect(input(first)).toMatchObject({ temperature: 99, drank: true, slept: true });
    expect(input(second)).toEqual(plain);
  });

  it('carries out its own council project and leaves the rest alone', () => {
    const s = found();
    expect(s.applyProject(dig())).toBe(false);
    const { x, y } = s.getCamp();
    expect(s.applyProject(dig({ x: x + 5, y }))).toBe(true);
    expect(s.getBuildings()).toHaveLength(0);
    expect(s.applyProject({ projectId: 'no-such-project', type: 'project' } as unknown as CouncilDecision)).toBe(false);
    expect(s.applyProject({ projectId: 'toString', type: 'project' } as unknown as CouncilDecision)).toBe(false);
    const farms = s.getFarms();
    const farm = { projectId: 'expand-farming', type: 'project', site: { x: x - 5, y } } as unknown as CouncilDecision;
    expect(s.applyProject(farm)).toBe(true);
    expect(s.getFarms()).toBe(farms + 1);
  });

  it('has its own council project planned by the rules it declares', () => {
    const demand = [{ id: 'civic-dig-wishing-well', severity: 1, reasons: ['nowhere to wish'] }];
    const posted = found().getBoardKnowledge();
    /** On which of three days the council orders a well. */
    const days = (over: Partial<TownBoardKnowledge>): number[] => {
      const council = new Council(1, { planningBudgetPerMonth: 300, projectCost: new Map([['dig-wishing-well', 1]]) });
      return [0, 1, 2].filter((day) =>
        council.act(day * 1440, { ...posted, ...over }, demand).some((d) => d.projectId === 'dig-wishing-well'),
      );
    };
    const room = { count: 1, workable: 5 };
    expect(days({ farms: room, productionPerMonth: new Map() })).toEqual([0, 1, 2]);
    expect(days({ farms: room, productionPerMonth: new Map([['food', 1e6]]) })).toEqual([0]);
    expect(days({ farms: { count: 5, workable: 5 }, productionPerMonth: new Map() })).toEqual([]);
  });

  it('posts on the town board and logs to the town', () => {
    const s = found();
    expect(s.getBoardKnowledge()).toMatchObject({ dead: 1234, children: 0, population: s.getPopulation() });
    s.applyProject(dig(s.getCamp()));
    expect(s.drainTradeEvents()).toContain('wishes: the council dug a well');
    expect(s.drainTradeEvents()).toEqual([]);
  });
});

describe('town registry: a piece with a workplace of its own', () => {
  /** Order a building of `typeId` and finish it on the spot. */
  function build(s: Settlement, typeId: string, site: { x: number; y: number }): Entity {
    s.applyProject({
      projectId: `build-${typeId}`,
      buildingTypeId: typeId,
      site,
      type: 'project',
    } as unknown as CouncilDecision);
    const [entity, building] = [...s.world.query(Building)].find(([, b]) => b.typeId === typeId)!;
    building.state = 'active';
    return entity;
  }
  function withPotter(): { s: Settlement; entity: Entity } {
    const s = found();
    const { x, y } = s.getCamp();
    return { s, entity: build(s, 'potter', { x: x + 5, y }) };
  }
  const idle = { workers: 0, atWork: false };

  it('says where its workers stand, and the most urgent workplace gets the best hand', () => {
    for (const [potterUrgency, tannerUrgency] of [
      [1, 2],
      [2, 1],
    ]) {
      const s = found();
      const { x, y } = s.getCamp();
      const [potter, tanner] = ['potter', 'tanner'].map((typeId, i) => build(s, typeId, { x: x + 5 + 3 * i, y }));
      const stands = new Map<Entity, [number, number]>([
        [potter, [x + 5, y + 2]],
        [tanner, [x + 8, y + 2]],
      ]);
      const people = [...s.world.query(Villager)];
      people.forEach(([, v], i) => (v.skills.crafting = i === 3 ? 1 : 0));
      const staff = (urgency: number, workplace: Entity) => (): Staffing => ({
        urgency,
        first: [workplace],
        grounds: new Map([[workplace, [stands.get(workplace)!]]]),
      });
      s.registerSystem({ name: 'potters', staffing: staff(potterUrgency, potter) });
      s.registerSystem({ name: 'tanners', staffing: staff(tannerUrgency, tanner) });
      s.tick();
      const urgent = potterUrgency < tannerUrgency ? potter : tanner;
      expect(s.jobs.get(people[3][0])).toMatchObject({ workplace: urgent, tile: stands.get(urgent) });
      for (const workplace of [potter, tanner]) {
        expect([...s.jobs.values()].filter((j) => j.workplace === workplace).map((j) => j.tile)).toEqual([
          stands.get(workplace),
        ]);
      }
    }
  });

  it('puts what its loads are worth in the books; a load nobody claims stays out', () => {
    const { s, entity } = withPotter();
    s.registerSystem({
      name: 'pots',
      booked: (typeId, quantity, source) => (typeId === 'pottery' && source === entity ? quantity * 2 : undefined),
    });
    townStore(s).received('pottery', 3, entity);
    expect(s.economy.getStock('pottery')).toBe(6);
    townStore(s).received('pottery', 3, entity + 1);
    expect(s.economy.getStock('pottery')).toBe(6);
  });

  it('says what its building is doing, and why nobody works there', () => {
    const { s, entity } = withPotter();
    expect(buildingActivity(s, entity, idle, 0)).toBe('no worker');
    // Not this piece's building: the next one is asked.
    s.registerSystem({ name: 'other', restingBecause: () => undefined, activity: () => undefined });
    let why: string | null = 'the clay is wet';
    s.registerSystem({ name: 'potters', restingBecause: (e) => (e === entity ? why : undefined) });
    expect(buildingActivity(s, entity, idle, 0)).toBe('the clay is wet');
    why = null;
    expect(buildingActivity(s, entity, idle, 0)).toBe('no worker');
    s.registerSystem({ name: 'fair', activity: (e) => (e === entity ? 'holding a pottery fair' : undefined) });
    expect(buildingActivity(s, entity, idle, 0)).toBe('holding a pottery fair');
  });

  it('calls villagers at its own minute: those it reaches think again at once', () => {
    const s = found();
    const minute = 10 * 60 + 17;
    const people = [...s.world.query(Villager)].map(([e]) => e);
    const asked: number[] = [];
    s.registerSystem({
      name: 'crier',
      wakeCalls: [
        {
          isDue: ({ timeOfDay }) => timeOfDay === minute,
          reaches: (entity) => (asked.push(entity), entity === people[2]),
        },
      ],
    });
    const lastThought = (): number[] => people.map((e) => s.world.getComponent(e, MindComponent)!.lastThinkTick);
    while (s.getTickCount() < minute - 1) s.tick();
    expect(asked).toEqual([]);
    const before = lastThought();
    s.tick();
    expect(asked).toEqual(people);
    expect(before[2]).toBeLessThan(minute);
    expect(lastThought()[2]).toBe(minute);
    s.tick();
    expect(asked).toHaveLength(people.length);
  });
});

describe('town registry: a piece in the save', () => {
  const copy = (state: WorldState): Record<string, unknown> => JSON.parse(jsonSerialize(state)); // as a save file holds it

  for (const kind of ['getState', 'saveState'] as const) {
    it(`goes out and comes back with ${kind}`, () => {
      const s = found();
      for (let i = 0; i < 100; i++) s.tick();
      well(s).wishes = 7;
      const state = copy(s[kind]());
      expect(state.wishingWell).toEqual({ wishes: 7 });
      const loaded = found();
      loaded.setState(state as unknown as WorldState);
      expect(well(loaded).wishes).toBe(7);
    });
  }

  it('starts afresh from a save made before the piece existed', () => {
    const s = found();
    const state = copy(s.saveState());
    delete state.wishingWell;
    well(s).wishes = 3;
    s.setState(state as unknown as WorldState);
    expect(well(s).wishes).toBe(0);
  });

  it('rejects a save with a bad part before touching the town', () => {
    const s = found();
    const state = copy(s.saveState());
    for (let i = 0; i < 100; i++) s.tick();
    const before = JSON.stringify(s.saveState());
    expect(() => s.setState({ ...state, wishingWell: { wishes: 'many' } } as unknown as WorldState)).toThrow(
      RangeError,
    );
    expect(() =>
      s.setState({
        ...state,
        tradeMigration: { lastMonth: 0.5, nextMigrantMonth: 0, migrantsThisYear: 0 },
      } as unknown as WorldState),
    ).toThrow(RangeError);
    expect(JSON.stringify(s.saveState())).toBe(before);
  });

  it('refuses to save over a field that is taken', () => {
    const s = found();
    s.registerSystem({ name: 'greedy', saved: { key: 'farms', take: () => 0, read: () => () => {} } });
    expect(() => s.getState()).toThrow(/greedy.*farms/);
  });
});
