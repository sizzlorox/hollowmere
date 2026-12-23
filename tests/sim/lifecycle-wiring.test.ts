import { describe, it, expect } from 'vitest';
import { World } from '../../src/sim/ecs.js';
import { Settlement } from '../../src/sim/settlement.js';
import { Villager, type Sex } from '../../src/sim/villager.js';
import {
  LifeStageComponent,
  PregnancyComponent,
  GraveComponent,
  GriefMemoryComponent,
  LifecycleSystem,
} from '../../src/sim/lifecycle.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import simData from '../../data/sim.json';
import type { CouncilDecision } from '../../src/sim/council.js';

function project(projectId: string, site?: { x: number; y: number }): CouncilDecision {
  return {
    decision: `Council orders ${projectId}`,
    projectId,
    type: 'project',
    site: site ?? undefined,
    buildingTypeId: projectId === 'build-house' ? 'woodenHouse' : undefined,
    budgetSpent: 0,
    reasons: [],
  };
}

import type { VillagerRecord } from '../../src/sim/genealogy.js';
function runYears(seed: number, years: number): Settlement {
  const s = new Settlement(seed);
  for (let t = 0; t < years * TICKS_PER_YEAR; t++) {
    s.tick();
  }
  return s;
}

function isLiving(g: unknown): boolean {
  if (typeof g !== 'object' || g === null) return false;
  const record = g as { dead: boolean };
  return typeof record.dead === 'boolean' && !record.dead;
}



// Cost (docs/devlog/04-test-budget.md): one settlement year is ~15 s. Seeds 1 and 42
// used to be simulated twice and seeds 7 and 11 once or twice more (~10 years, ~2.5 min).
// Now one-year runs of seeds 1, 2 and 42 are computed once and shared by the tests that
// only read a finished run.
const SHARED_SEEDS = [1, 2, 42] as const;
interface SharedRun {
  initialPopulation: number;
  settlement: Settlement;
}
const sharedRuns = new Map<number, SharedRun>();
/** Seed `seed` after one year, simulated once. */
function oneYear(seed: number): SharedRun {
  let run = sharedRuns.get(seed);
  if (run === undefined) {
    const settlement = new Settlement(seed);
    const initialPopulation = settlement.getState().population;
    for (let t = 0; t < TICKS_PER_YEAR; t++) settlement.tick();
    run = { initialPopulation, settlement };
    sharedRuns.set(seed, run);
  }
  return run;
}

describe('settlement: lifecycle is the sole population driver', () => {
  it('population stays in sync with the genealogy living count across seeds and years', () => {
    for (const seed of SHARED_SEEDS) {
      const state = oneYear(seed).settlement.getState();
      expect(state.population).toBe((state.genealogy as unknown[]).filter(isLiving).length);
    }
  });

  it('is deterministic: same seed yields identical yearly records', () => {
    // Was seed 11 run twice; now a fresh seed-1 run is compared with the shared one.
    const a = oneYear(1).settlement.snapshot().records;
    const b = runYears(1, 1).snapshot().records;
    expect(b).toHaveLength(1);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('yearly records sum deaths by cause to the total deaths', () => {
    // Was one run of seed 7; now the records of all three shared seeds.
    const records = SHARED_SEEDS.flatMap((seed) => oneYear(seed).settlement.snapshot().records);
    expect(records).toHaveLength(SHARED_SEEDS.length);
    for (const record of records) {
      expect(record.births).toBeGreaterThanOrEqual(0);
      expect(record.deaths).toBeGreaterThanOrEqual(0);
      expect(Object.values(record.deathsByCause).reduce((a, b) => a + b, 0)).toBe(
        record.deaths,
      );
    }
  });

  it('population change equals recorded births minus deaths, not unexplained drift', () => {
    for (const seed of [1, 42]) {
      const { settlement: s, initialPopulation: initial } = oneYear(seed);
      const state = s.getState();
      const records = s.snapshot().records;
      const births = records.reduce((sum, r) => sum + r.births, 0);
      const deaths = records.reduce((sum, r) => sum + r.deaths, 0);
      // Every net change in population is accounted for by lifecycle births and
      // deaths and by admitted migrants (adults with no parents arriving after
      // tick 0), all recorded in the genealogy — never by aggregate randomness.
      const newcomers = (state.genealogy as VillagerRecord[]).filter(
        (g) => g.bornTick > 0 && g.mother === null && g.father === null && g.ageDays >= 16 * 360,
      ).length;
      expect(state.population - initial).toBe(births - deaths + newcomers);
      expect(state.population).toBe((state.genealogy as unknown[]).filter(isLiving).length);
    }
  });

  it('a newborn is mirrored into the genealogy with its mother', () => {
    // Free a housing slot so a couple can conceive; without it the town is at
    // capacity (2 houses x 4 slots = 8 founders) and no birth can occur.
    const s = new Settlement(1);
    // No council, so no woodcutter: give the hearths wood for the winter, or
    // the mothers freeze when the cart's 60 kg runs out.
    const start = s.getState();
    s.setState({ ...start, economy: { ...start.economy, stocks: [...start.economy.stocks.filter(([id]) => id !== 'firewood'), ['firewood', 1000]] } });
    s.applyProject(project('build-house', { x: 5, y: 5 }));
    for (let t = 0; t < TICKS_PER_YEAR; t++) {
      s.tick();
    }
    const state = s.getState();
    const genealogy = state.genealogy as unknown as VillagerRecord[];
    // Note: infant mortality is high in this tuning, so a newborn may not
    // survive to the end of the year. The wiring assertion is that the birth
    // event was attributed to a specific mother in the genealogy.
    // Born in town: after tick 0 and younger than any migrant (migrants arrive
    // as adults, Settlement.admitSettlers).
    const children = genealogy.filter((g) => g.bornTick !== 0 && g.ageDays < 16 * 360);
    expect(children.length).toBeGreaterThan(0); // a lifecycle birth actually occurred
    for (const child of children) expect(child.mother).not.toBeNull();
  });

  it('a save keeps the sex of each newborn, so a load cannot turn a daughter into a son', () => {
    // The genealogy is what a save stores. Seed 13 has three children by day 170,
    // and its genealogy once drew their sexes from its own stream, so a load gave
    // one of them the other sex (and the lifecycle then diverged).
    const s = new Settlement(13);
    for (let t = 0; t < 170 * TICKS_PER_DAY; t++) s.tick();
    // Newborns have no needs/mind yet, so getVillagers() skips them; read the ECS.
    const sexes = (x: Settlement) =>
      [...(x as unknown as { world: World }).world.query(Villager)].map(([, v]) => `${v.sex}${v.dead ? '+' : ''}`);
    expect(sexes(s).length).toBeGreaterThan(simData.settlement.startingPopulation);
    const restored = new Settlement(13);
    restored.setState(structuredClone(s.getState()));
    expect(sexes(restored)).toEqual(sexes(s));
  });
});

describe('lifecycle: courtship, marriage, birth and burial change the population', () => {
  it('a couple marries, conceives with a free house, gives birth, and an elder dies leaving a grave and grief', () => {
    function traits(): Record<string, number> {
      return { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 };
    }
    function skills(): Record<string, number> {
      return {
        farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0,
      };
    }
    function spawn(
      world: World,
      name: string,
      sex: Sex,
      ageYears: number,
      home: number | null = null,
    ): number {
      const id = world.createEntity();
      world.addComponent(id, Villager, {
        name,
        sex,
        ageYears,
        mother: null,
        father: null,
        spouse: null,
        children: [],
        traits: traits() as unknown as Record<string, number>,
        skills: skills() as unknown as Record<string, number>,
        weightLimitKg: 15,
        home,
        workplace: null,
      });
      world.addComponent(id, LifeStageComponent, { stage: 'adult' });
      return id;
    }

    const world = new World();
    const system = new LifecycleSystem(42);
    let tick = 0;
    const step = (n: number): void => {
      for (let i = 0; i < n; i++) {
        system.tick(world, tick);
        tick += 1;
      }
    };

    const husband = spawn(world, 'Hagen', 'male', 30);
    const wife = spawn(world, 'Freya', 'female', 28);

    // Courtship and marriage (no house yet, so no pregnancy is possible).
    step(Math.floor(0.5 * TICKS_PER_YEAR));
    expect(world.getComponent(husband, Villager)!.spouse).toBe(wife);
    expect(world.getComponent(wife, Villager)!.spouse).toBe(husband);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(false);

    // A free house appears: conception can now occur.
    const house = world.createEntity();
    world.addComponent(house, Building, { typeId: 'woodenHouse', state: 'active' });
    world.getComponent(husband, Villager)!.home = house;
    world.getComponent(wife, Villager)!.home = house;
    // Fertility is a daily chance, so step until she conceives (within half a
    // year): a fixed horizon could outlast the whole gestation and miss it.
    const conceiveBy = tick + Math.floor(0.5 * TICKS_PER_YEAR);
    while (tick < conceiveBy && !world.hasComponent(wife, PregnancyComponent)) step(1);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(true);

    // The pregnancy comes to term and the child is born with its parents.
    // The birth fires on the tick where `tick >= dueTick`, so step one past it.
    const pregnancy = world.getComponent(wife, PregnancyComponent)!;
    step(pregnancy.dueTick - tick + 1);
    const childEntry = Array.from(world.query(Villager)).find(
      ([, v]) => v.mother === wife || v.father === wife,
    );
    expect(childEntry).toBeDefined();
    const childId = childEntry![0];
    const childV = world.getComponent(childId, Villager)!;
    expect(childV.mother).toBe(wife);
    expect(childV.father).toBe(husband);
    expect(world.getComponent(wife, Villager)!.children).toContain(childId);
    expect(world.hasComponent(wife, PregnancyComponent)).toBe(false);

    // An elder dies of old age, leaving a grave and a spouse grief memory.
    const elder = spawn(world, 'Olaf', 'male', 80);
    const elderSpouse = spawn(world, 'Astrid', 'female', 78);
    world.getComponent(elder, Villager)!.spouse = elderSpouse;
    world.getComponent(elderSpouse, Villager)!.spouse = elder;
    step(1);
    const elderV = world.getComponent(elder, Villager)!;
    expect(elderV.dead).toBe(true);
    expect(elderV.causeOfDeath).toBe('oldAge');

    const grave = Array.from(world.query(GraveComponent)).find(
      ([, g]) => g.deceasedName === 'Olaf',
    );
    expect(grave).toBeDefined();
    expect(grave![1].buried).toBe(true);

    const grief = world.getComponent(elderSpouse, GriefMemoryComponent);
    expect(grief).toBeDefined();
    expect(grief!.memories.some((m) => m.relationship === 'spouse' && m.deceasedName === 'Olaf')).toBe(
      true,
    );
  });
});
