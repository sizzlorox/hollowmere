import { describe, it, expect } from 'vitest';
import type { Tile } from '../src/sim/worldgen.js';
import {
  Council,
  type ChronicleEntry,
  type CouncilDecision,
  type CouncilPersonality,
  type CouncilTuning,
  type TownBoardKnowledge,
  type SiteContext,
} from '../src/sim/council.js';
import { applyProject, type ProjectPlan } from '../src/sim/town-projects.js';
import { generateWorld } from '../src/sim/worldgen.js';
import { Settlement } from '../src/sim/settlement.js';
import { buildSiteContext } from '../src/sim/site-context.js';
import { buildingType } from '../src/sim/building.js';

/** 30 days of 1440 ticks: one council month. */
const TICKS_PER_MONTH = 30 * 1440;

const TUNING: CouncilTuning = {
  forecastHorizonMonths: 6,
  planningBudgetPerMonth: 10,
  projectCost: new Map([
    ['expand-farming', 4],
    ['build-house', 6],
    ['assign-woodcutters', 3],
  ]),
  foodShortfallRiskThreshold: 0.4,
  housingOccupancyThreshold: 0.85,
  safetyMarginMultiplier: 1.5,
};

const CAUTIOUS: CouncilPersonality = {
  caution: 0.8,
  expansionism: 0.2,
  farmingFirst: 0.9,
};
const EXPANSIONIST: CouncilPersonality = {
  caution: 0.2,
  expansionism: 0.8,
  farmingFirst: 0.4,
};

function baseBoard(): TownBoardKnowledge {
  return {
    tick: 8 * 30 * 1440,
    year: 1,
    month: 8, // Autumn: last month before winter
    season: 2,
    population: 20,
    stocks: new Map([['food', 50]]),
    consumptionPerMonth: new Map([['food', 120]]),
    productionPerMonth: new Map([['food', 0]]),
    housingCapacity: 0,
    housingOccupied: 0,
  };
}

/** Board where 20 settlers have 50 kg of food, consume 120 kg/month, produce
 * nothing, and winter starts next month. A clear forecast shortfall. */
function shortfallBoard(): TownBoardKnowledge {
  return baseBoard();
}

/** Board with housing almost full, so a housing problem exists alongside food. */
function crowdedBoard(): TownBoardKnowledge {
  return { ...baseBoard(), housingCapacity: 10, housingOccupied: 9 };
}

function healthyBoard(): TownBoardKnowledge {
  return {
    ...baseBoard(),
    month: 9, // Winter: harvest has come in
    stocks: new Map([['food', 2000]]),
    consumptionPerMonth: new Map([['food', 120]]),
    productionPerMonth: new Map([['food', 200]]), // surplus: net +80 kg/month, truly healthy
  };
}

function expectEntriesLogged(entries: ReadonlyArray<ChronicleEntry>): void {
  for (const entry of entries) {
    expect(typeof entry.decision).toBe('string');
    expect(entry.decision.length).toBeGreaterThan(0);
    expect(Array.isArray(entry.reasons)).toBe(true);
    expect(entry.reasons.length).toBeGreaterThan(0);
    for (const reason of entry.reasons) {
      expect(typeof reason).toBe('string');
      expect(reason.length).toBeGreaterThan(0);
    }
    expect(typeof entry.tick).toBe('number');
    expect(typeof entry.year).toBe('number');
    expect(typeof entry.month).toBe('number');
  }
}

function decisionsOfType(decisions: CouncilDecision[], type: ChronicleEntry['type']): CouncilDecision[] {
  return decisions.filter((d) => d.type === type);
}

describe('council: assess — resource forecasts from town-board knowledge', () => {
  it('forecasts food to deplete within the first month when consumption exceeds stock', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const forecasts = council.assess(shortfallBoard());
    const food = forecasts.find((f) => f.resourceId === 'food');
    expect(food).toBeDefined();
    expect(food!.monthsUntilDepletion).toBeLessThanOrEqual(1);
    expect(food!.shortfallKg).toBeGreaterThan(0);
    expect(food!.risk).toBe('high');
    expect(food!.reasons.length).toBeGreaterThan(0);
  });

  it('is deterministic: same seed and knowledge yield identical forecasts', () => {
    const a = new Council(7, TUNING, CAUTIOUS).assess(shortfallBoard());
    const b = new Council(7, TUNING, CAUTIOUS).assess(shortfallBoard());
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });

  it('reports no depletion within the horizon when stocks comfortably cover it', () => {
    const board = healthyBoard();
    const council = new Council(7, TUNING, CAUTIOUS);
    const forecasts = council.assess(board);
    const food = forecasts.find((f) => f.resourceId === 'food');
    expect(food!.risk).toBe('none');
    expect(food!.monthsUntilDepletion).toBeNull();
  });
});

describe('council: prioritise — ranked problem list', () => {
  it('ranks the food shortfall as the top problem', () => {
    const board = shortfallBoard();
    const council = new Council(7, TUNING, CAUTIOUS);
    const forecasts = council.assess(board);
    const problems = council.prioritise(forecasts, board);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems[0].id).toBe('food-shortfall');
    expect(problems[0].severity).toBeGreaterThan(0);
    expect(problems[0].reasons.length).toBeGreaterThan(0);
  });

  it('raises a housing problem when occupancy is above the threshold', () => {
    const board = crowdedBoard();
    const council = new Council(7, TUNING, CAUTIOUS);
    const forecasts = council.assess(board);
    const problems = council.prioritise(forecasts, board);
    expect(problems.some((p) => p.id === 'housing-shortage')).toBe(true);
    expect(problems.find((p) => p.id === 'housing-shortfall')).toBeUndefined();
  });

  it('is deterministic across repeated prioritisation', () => {
    const board = crowdedBoard();
    const council = new Council(7, TUNING, CAUTIOUS);
    const forecasts = council.assess(board);
    const a = council.prioritise(forecasts, board);
    const b = council.prioritise(forecasts, board);
    expect(JSON.stringify(a)).toEqual(JSON.stringify(b));
  });
});

describe('council: act — projects, budget, chronicle', () => {
  it('issues a project in a forecast-shortfall scenario and logs every decision with reasons', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const knowledge = shortfallBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const decisions = council.act(knowledge.tick, knowledge, problems);

    expect(decisions.length).toBeGreaterThan(0);
    const projects = decisionsOfType(decisions, 'project');
    expect(projects.length).toBeGreaterThan(0);
    expect(projects.some((p) => p.projectId === 'expand-farming')).toBe(true);
    for (const project of projects) {
      expect(project.budgetSpent).toBeGreaterThan(0);
    }

    const entries = council.chronicle();
    expectEntriesLogged(entries);
    // Every returned decision has a matching chronicle entry.
    for (const decision of decisions) {
      expect(entries.some((e) => e.decision === decision.decision && e.type === decision.type)).toBe(true);
      const entry = entries.find((e) => e.decision === decision.decision);
      expect(entry!.reasons).toContain(decision.reasons[0]);
    }
    // The food project's chronicle entry explains itself in plain terms.
    const projectEntry = entries.find((e) => e.projectId === 'expand-farming');
    expect(projectEntry).toBeDefined();
    const text = (projectEntry!.decision + ' ' + projectEntry!.reasons.join(' ')).toLowerCase();
    expect(text).toMatch(/food/);
    expect(text).toMatch(/forecast|run out|shortfall/);
  });

  it('respects the monthly planning budget: only one project fits, the rest are deferred', () => {
    const tightTuning: CouncilTuning = { ...TUNING, planningBudgetPerMonth: 5 };
    const council = new Council(7, tightTuning, CAUTIOUS);
    const knowledge = crowdedBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const decisions = council.act(knowledge.tick, knowledge, problems);

    const projects = decisionsOfType(decisions, 'project');
    expect(projects.length).toBe(1);
    expect(projects[0].projectId).toBe('expand-farming'); // cheaper, first in priority
    const deferrals = decisionsOfType(decisions, 'deferral');
    expect(deferrals.length).toBeGreaterThan(0);
    expectEntriesLogged(council.chronicle());
  });

  it('does not re-issue a project while one is already active for the problem', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const knowledge = shortfallBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const first = council.act(knowledge.tick, knowledge, problems);
    expect(decisionsOfType(first, 'project').length).toBe(1);

    // Same problem next month, project still active: no duplicate project.
    const nextMonth = {
      ...knowledge,
      month: 9,
      tick: knowledge.tick + 30 * 1440,
    };
    const second = council.act(nextMonth.tick, nextMonth, council.prioritise(council.assess(nextMonth), nextMonth));
    const newProjects = decisionsOfType(second, 'project').filter((p) => p.projectId === 'expand-farming');
    expect(newProjects.length).toBe(0);
  });

  it('does not order a new food project when the board reports healthy stocks', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const knowledge = shortfallBoard();
    const first = council.act(knowledge.tick, knowledge, council.prioritise(council.assess(knowledge), knowledge));
    expect(decisionsOfType(first, 'project').length).toBeGreaterThan(0);

    const healthy = council.assess(healthyBoard());
    const problems = council.prioritise(healthy, healthyBoard());
    const second = council.act(healthyBoard().tick, healthyBoard(), problems);
    expect(problems.some((p) => p.id === 'food-shortfall')).toBe(false);
    expect(decisionsOfType(second, 'project').length).toBe(0);
  });

  it('is deterministic: identical runs produce identical decisions and chronicle', () => {
    const run = (seed: number) => {
      const council = new Council(seed, TUNING, CAUTIOUS);
      const knowledge = shortfallBoard();
      const decisions = council.act(
        knowledge.tick,
        knowledge,
        council.prioritise(council.assess(knowledge), knowledge),
      );
      return {
        decisions: JSON.stringify(decisions),
        chronicle: JSON.stringify(council.chronicle()),
      };
    };
    // The council is deterministic from board knowledge + personality traits;
    // the seed stabilises any RNG-driven variation (none in this version).
    expect(run(7)).toEqual(run(7));
  });
});

describe("council: personalities from elders' traits", () => {
  it('a cautious council refuses migrants an expansionist council accepts', () => {
    // 400 kg food, 120 kg/month consumption, 20 settlers, 10 free houses.
    // Food lasts 3.33 months: above the expansionist buffer (2.6), below the
    // cautious buffer (4.4).
    const board: TownBoardKnowledge = {
      tick: 0,
      year: 1,
      month: 5,
      season: 1,
      population: 20,
      stocks: new Map([['food', 400]]),
      consumptionPerMonth: new Map([['food', 120]]),
      productionPerMonth: new Map([['food', 0]]),
      housingCapacity: 30,
      housingOccupied: 20,
    };

    const cautious = new Council(7, TUNING, CAUTIOUS);
    const cautiousVerdict = cautious.evaluateMigrants(4, board);
    expect(cautiousVerdict.accept).toBe(false);
    expect(cautiousVerdict.reasons.length).toBeGreaterThan(0);

    const expansionist = new Council(7, TUNING, EXPANSIONIST);
    const expansionistVerdict = expansionist.evaluateMigrants(4, board);
    expect(expansionistVerdict.accept).toBe(true);
    expect(expansionistVerdict.reasons.length).toBeGreaterThan(0);

    // Both verdicts are logged as chronicle entries with reasons.
    const entries = expansionist.chronicle();
    expect(entries.length).toBeGreaterThan(0);
    expectEntriesLogged(entries);
  });

  it('is deterministic for a fixed seed and personality', () => {
    const board: TownBoardKnowledge = {
      tick: 0,
      year: 1,
      month: 5,
      season: 1,
      population: 10,
      stocks: new Map([['food', 100]]),
      consumptionPerMonth: new Map([['food', 60]]),
      productionPerMonth: new Map([['food', 0]]),
      housingCapacity: 20,
      housingOccupied: 10,
    };
    const a = new Council(3, TUNING, CAUTIOUS).evaluateMigrants(2, board);
    const b = new Council(3, TUNING, CAUTIOUS).evaluateMigrants(2, board);
    expect(a).toEqual(b);
  });
});

describe('council: act — site scoring and roads', () => {
  function tile(overrides: Partial<Tile>): Tile {
    return {
      x: 10,
      y: 20,
      elevation: 0.1,
      terrain: 'grass',
      river: false,
      lake: false,
      fertility: 0.5,
      moisture: 0.5,
      forestDensity: 0.2,
      forestAge: 0.3,
      deposit: 'none',
      meadow: false,
      wildFood: false,
      ...overrides,
    };
  }

  it('refuses to score a water tile as buildable', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const score = council.scoreSite(tile({ terrain: 'water', fertility: 0.9 }), {
      canPave: () => true,
      homes: [],
      storage: [],
      resources: [],
      roads: new Set(),
      buildings: [],
      candidates: [],
      purpose: 'field',
    });
    expect(score.score).toBe(0);
    expect(score.reasons.some((r) => r.toLowerCase().includes('water'))).toBe(true);
  });

  it('scores a fertile, roadside field site above zero with explanatory reasons', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const score = council.scoreSite(tile({ fertility: 0.9, terrain: 'grass' }), {
      canPave: () => true,
      homes: [{ x: 12, y: 21 }],
      storage: [{ x: 11, y: 20 }],
      resources: [{ x: 8, y: 18 }],
      roads: new Set(['10,21', '9,20']),
      buildings: [{ x: 30, y: 40 }],
      candidates: [],
      purpose: 'field',
    });
    expect(score.score).toBeGreaterThan(0);
    expect(score.score).toBeLessThanOrEqual(1);
    expect(score.reasons.length).toBeGreaterThan(0);
    const text = score.reasons.join(' ').toLowerCase();
    expect(text).toMatch(/fertile/);
  });
});
describe('council: act with site selection — scores a candidate and lays roads', () => {
  const housingTuning: CouncilTuning = {
    ...TUNING,
    planningBudgetPerMonth: 100,
    projectCost: new Map([
      ['expand-farming', 4],
      ['build-house', 6],
    ]),
  };

  /** Free ground for a 2x2 house at each of `plots`, and nowhere else. */
  function siteContext(
    plots: Array<{ x: number; y: number; fertility: number }>,
    buildings: Array<{ x: number; y: number }> = [],
    roads: Set<string> = new Set(),
  ): SiteContext {
    const candidates = plots.flatMap(({ x, y, fertility }) =>
      buildingType('woodenHouse').footprint.map((f) => ({ x: x + f.dx, y: y + f.dy, fertility })),
    );
    return {
      canPave: () => true,
      homes: [{ x: 0, y: 0 }],
      storage: [{ x: 2, y: 2 }],
      resources: [],
      roads,
      buildings,
      purpose: 'house',
      candidates: candidates.map((c) => ({
        x: c.x,
        y: c.y,
        elevation: 0.1,
        terrain: 'grass',
        river: false,
        lake: false,
        fertility: c.fertility,
        moisture: 0.5,
        forestDensity: 0.2,
        forestAge: 0.3,
        deposit: 'none',
        meadow: false,
        wildFood: false,
      })),
    };
  }

  it('selects the highest-scoring candidate site and records it on the decision', () => {
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = crowdedBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const housing = problems.find((p) => p.id === 'housing-shortage');
    expect(housing).toBeDefined();

    const decisions = council.act(
      knowledge.tick,
      knowledge,
      [housing!],
      siteContext([
        { x: 30, y: 30, fertility: 0.9 }, // far from home: low score
        { x: 2, y: 2, fertility: 0.5 }, // close to home: high score
      ]),
    );

    const projects = decisionsOfType(decisions, 'project');
    const build = projects.find((p) => p.projectId === 'build-house');
    expect(build).toBeDefined();
    expect(build!.site).toEqual({ x: 2, y: 2 });
    expect(build!.buildingTypeId).toBe('woodenHouse');
    expect(build!.roadTiles!.length).toBeGreaterThan(0);
    expect(build!.reasons.length).toBeGreaterThan(0);
  });

  it('lays road tiles from the nearest road/home to the chosen site', () => {
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = crowdedBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const housing = problems.find((p) => p.id === 'housing-shortage');
    expect(housing).toBeDefined();

    const roads = new Set(['0,0', '0,1', '0,2']);
    const decisions = council.act(
      knowledge.tick,
      knowledge,
      [housing!],
      siteContext([{ x: 2, y: 4, fertility: 0.5 }], [], roads),
    );

    const build = decisionsOfType(decisions, 'project').find((p) => p.projectId === 'build-house');
    // Tile by tile from the road at 0,2 up to the house, not onto it.
    const path = ['0,2', ...build!.roadTiles!, '2,4'].map((key) => key.split(',').map(Number));
    expect(path).toHaveLength(5);
    for (let i = 1; i < path.length; i++) {
      expect(Math.abs(path[i][0] - path[i - 1][0]) + Math.abs(path[i][1] - path[i - 1][1])).toBe(1);
    }
  });

  it('sites a field plot for expand-farming, so the farm has a place to be farmed', () => {
    // Farming was books only: no field stood on the map, so no farmer ever
    // worked one (devlog 42). The order now carries a site like any build.
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = shortfallBoard();
    const problems = council.prioritise(council.assess(knowledge), knowledge);
    const decisions = council.act(
      knowledge.tick,
      knowledge,
      problems,
      siteContext([
        { x: 30, y: 30, fertility: 0.1 },
        { x: 3, y: 3, fertility: 0.9 },
      ]),
    );
    const farm = decisionsOfType(decisions, 'project').find((p) => p.projectId === 'expand-farming');
    expect(farm).toBeDefined();
    expect(farm!.buildingTypeId).toBe('field');
    expect(farm!.site).toEqual({ x: 3, y: 3 });
  });

  it('adds no field to a town on a map when there is no free ground to lay it on', () => {
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = shortfallBoard();
    const problems = council.prioritise(council.assess(knowledge), knowledge);
    const decisions = council.act(knowledge.tick, knowledge, problems, siteContext([]));
    const farm = decisions.find((d) => d.projectId === 'expand-farming')!;
    expect(farm.site).toBeUndefined();

    const town = new Settlement(42, generateWorld(42));
    const farms = town.getFarms();
    for (const order of [farm, { ...farm, projectId: 'sow-grain' }]) {
      expect(applyProject(town, order)).toBe(false);
    }
    expect(town.economy.getFields()).toEqual([]);
    expect(town.getFarms()).toBe(farms);
  });

  it('every returned project decision has a matching chronicle entry with reasons', () => {
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = crowdedBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const decisions = council.act(knowledge.tick, knowledge, problems, siteContext([{ x: 2, y: 2, fertility: 0.5 }]));

    const entries = council.chronicle();
    for (const decision of decisions) {
      const entry = entries.find((e) => e.decision === decision.decision && e.type === decision.type);
      expect(entry).toBeDefined();
      expect(entry!.reasons.length).toBeGreaterThan(0);
    }
  });

  it('demolishes a building when no problems exist and budget remains, with a reason', () => {
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = healthyBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    expect(problems.length).toBe(0);

    const decisions = council.act(
      knowledge.tick,
      knowledge,
      problems,
      siteContext(
        [],
        [
          { x: 50, y: 50 }, // far from home at 0,0 -> demolish target
          { x: 1, y: 1 }, // close to home -> kept
        ],
      ),
    );

    const demolish = decisionsOfType(decisions, 'project').find((p) => p.projectId === 'demolish');
    expect(demolish).toBeDefined();
    expect(demolish!.site).toEqual({ x: 50, y: 50 });
    expect(demolish!.reasons.length).toBeGreaterThan(0);
  });
});

describe('council: act — repairs damaged buildings', () => {
  const repairTuning: CouncilTuning = {
    ...TUNING,
    projectCost: new Map([...TUNING.projectCost, ['repair', 1]]),
  };
  const damaged = (
    x: number,
    typeId: string,
    condition: number,
    repairOrdered = false,
  ): NonNullable<TownBoardKnowledge['damagedBuildings']>[number] => ({ x, y: 5, typeId, condition, repairOrdered });

  it('orders a repair of a damaged building at its tile, logged in the chronicle with the condition and materials', () => {
    const council = new Council(7, repairTuning);
    const board: TownBoardKnowledge = { ...healthyBoard(), damagedBuildings: [damaged(3, 'woodenHouse', 0.3)] };
    const decisions = council.act(board.tick, board, []);

    const repairs = decisions.filter((d) => d.projectId === 'repair');
    expect(repairs).toHaveLength(1);
    expect(repairs[0].type).toBe('project');
    expect(repairs[0].site).toEqual({ x: 3, y: 5 });
    expect(repairs[0].buildingTypeId).toBe('woodenHouse');
    expect(repairs[0].budgetSpent).toBe(1);
    const reasons = repairs[0].reasons.join(' | ');
    expect(reasons).toContain('condition 30%');
    expect(reasons).toMatch(/\d+ log/);
    expect(reasons).toMatch(/\d+ plank/);

    const entry = council.chronicle().find((e) => e.projectId === 'repair');
    expect(entry).toBeDefined();
    expect(entry!.decision).toBe(repairs[0].decision);
    expect(entry!.reasons).toEqual(repairs[0].reasons);
  });

  it('does not order a second repair for a building whose repair is already under way', () => {
    const council = new Council(7, repairTuning);
    const board: TownBoardKnowledge = { ...healthyBoard(), damagedBuildings: [damaged(3, 'woodenHouse', 0.3, true)] };
    expect(council.act(board.tick, board, []).filter((d) => d.projectId === 'repair')).toHaveLength(0);
  });

  it('repairs housing first, then the worst condition, and spends at most its repair share of the budget', () => {
    const council = new Council(7, repairTuning);
    const board: TownBoardKnowledge = {
      ...healthyBoard(),
      damagedBuildings: [
        damaged(1, 'mill', 0.35),
        damaged(2, 'bakery', 0.1),
        damaged(3, 'woodenHouse', 0.38),
        damaged(4, 'tailor', 0.2),
        damaged(5, 'potter', 0.3),
        damaged(6, 'smithy', 0.25),
        damaged(7, 'tanner', 0.15),
      ],
    };
    const repairs = council.act(board.tick, board, []).filter((d) => d.projectId === 'repair');
    const spent = repairs.reduce((sum, d) => sum + d.budgetSpent, 0);
    expect(repairs.length).toBeGreaterThan(1);
    expect(spent).toBeLessThanOrEqual(repairTuning.planningBudgetPerMonth / 2);
    expect(repairs.map((d) => d.site!.x)).toEqual([3, 2, 7, 4, 6].slice(0, repairs.length));
  });

  it('does not demolish a building in a month it orders repairs', () => {
    const council = new Council(7, repairTuning);
    const board: TownBoardKnowledge = { ...healthyBoard(), damagedBuildings: [damaged(50, 'mill', 0.3)] };
    const context: SiteContext = {
      homes: [{ x: 0, y: 0 }],
      storage: [],
      resources: [],
      roads: new Set(),
      buildings: [{ x: 50, y: 5 }],
      canPave: () => true,
      purpose: 'house',
      candidates: [],
    };
    // Same board without the damaged building: the council would demolish it.
    expect(
      new Council(7, repairTuning).act(board.tick, healthyBoard(), [], context).some((d) => d.projectId === 'demolish'),
    ).toBe(true);
    const decisions = council.act(board.tick, board, [], context);
    expect(decisions.some((d) => d.projectId === 'repair')).toBe(true);
    expect(decisions.some((d) => d.projectId === 'demolish')).toBe(false);
  });

  it('orders no repair when the tuning has no repair project cost', () => {
    const council = new Council(7, TUNING);
    const board: TownBoardKnowledge = { ...healthyBoard(), damagedBuildings: [damaged(3, 'woodenHouse', 0.3)] };
    expect(council.act(board.tick, board, []).filter((d) => d.projectId === 'repair')).toHaveLength(0);
  });
});

describe('council: survival first: shelter, food, firewood before crafts and civic', () => {
  /** A fresh camp as the settlement posts it on day one: tents hold everyone,
   *  the cart brought plenty of food, nothing is built, and the town already
   *  wants bread, cheese, pottery and remedies it cannot make. */
  function campBoard(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
    return {
      tick: 0,
      year: 0,
      month: 0,
      season: 0,
      population: 8,
      stocks: new Map([
        ['food', 2000],
        ['grain', 120],
        ['firewood', 60],
        ['log', 40],
        ['tool', 2],
        ['clothing', 8],
        ['pottery', 0],
        ['remedies', 0],
        ['bread', 0],
        ['cheese', 0],
      ]),
      consumptionPerMonth: new Map([
        ['food', 24],
        ['tool', 0.16],
        ['clothing', 0.08],
        ['pottery', 0.08],
        ['remedies', 0.04],
        ['bread', 2],
        ['cheese', 2],
      ]),
      productionPerMonth: new Map([['food', 66]]),
      housingCapacity: 12,
      housingOccupied: 8,
      underway: new Map(),
      standing: new Map(),
      children: 0,
      dead: 0,
      bridgeSite: null,
      ...over,
    };
  }
  const plan = (council: Council, board: TownBoardKnowledge): CouncilDecision[] =>
    council.act(board.tick, board, council.prioritise(council.assess(board), board));
  const ordered = (decisions: CouncilDecision[]): string[] =>
    decisions.filter((d) => d.type === 'project').map((d) => d.projectId!);
  const foundations = new Map([
    ['woodenHouse', 1],
    ['hunterLodge', 1],
    ['woodcutter', 1],
    ['well', 1],
  ]);

  it('orders a house and a food building in the first month, not a bakery or a town board', () => {
    const orders = ordered(plan(new Council(42), campBoard()));
    expect(orders).toEqual(['build-house', 'build-hunterLodge']);
  });

  it('orders the woodcutter next once the house and food building are underway', () => {
    const board = campBoard({
      underway: new Map([
        ['woodenHouse', 1],
        ['hunterLodge', 1],
      ]),
    });
    expect(ordered(plan(new Council(42), board))[0]).toBe('woodcutter');
  });

  it('does not re-order a foundation that already stands', () => {
    const board = campBoard({ standing: foundations });
    const orders = ordered(plan(new Council(42), board));
    expect(orders).not.toContain('build-house');
    expect(orders).not.toContain('build-hunterLodge');
    expect(orders).not.toContain('woodcutter');
  });

  it('holds the town board until shelter, food and firewood are at least underway', () => {
    const missingWood = campBoard({
      underway: new Map([
        ['woodenHouse', 1],
        ['hunterLodge', 1],
      ]),
    });
    const council = new Council(42);
    expect(council.prioritise(council.assess(missingWood), missingWood).map((p) => p.id)).not.toContain(
      'civic-townBoard',
    );
    const ready = campBoard({ standing: foundations });
    expect(council.prioritise(council.assess(ready), ready).map((p) => p.id)).toContain('civic-townBoard');
  });

  it('orders the mill, not a bakery, for a bread shortfall with no flour and no mill', () => {
    const board = campBoard({ standing: foundations });
    const decisions = plan(new Council(42), board);
    const orders = ordered(decisions);
    expect(orders).not.toContain('bakery');
    expect(orders).toContain('mill');
    const mill = decisions.find((d) => d.projectId === 'mill')!;
    expect(mill.decision).toMatch(/bread/);
    expect(mill.decision).toMatch(/flour/);
  });

  it('orders the bakery for a bread shortfall once a mill stands', () => {
    const board = campBoard({ standing: new Map([...foundations, ['mill', 1]]) });
    expect(ordered(plan(new Council(42), board))).toContain('bakery');
  });

  it('sows grain, not a mill, when flour is wanted and the town has no grain at all', () => {
    const stocks = new Map(campBoard().stocks);
    stocks.set('grain', 0);
    const board = campBoard({ standing: foundations, stocks });
    const orders = ordered(plan(new Council(42), board));
    expect(orders).not.toContain('mill');
    expect(orders).not.toContain('bakery');
    expect(orders).toContain('sow-grain');
  });

  describe('iron ore: the bloomery drains the ore, and a mine is where miners dig it', () => {
    // The council raised ironOre-shortfall every month from the first bloomery
    // and mapped it to no project, so no mine was ever built and no miner ever
    // worked (devlog 42). A mine adds nothing to the forecast books (its ore
    // comes in as work loads), so one standing or underway mine meets the need;
    // without that the council would order a mine every month.
    const oreBoard = (over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge =>
      campBoard({
        stocks: new Map([
          ['food', 2000],
          ['ironOre', 200],
        ]),
        consumptionPerMonth: new Map([
          ['food', 24],
          ['ironOre', 1],
        ]),
        standing: new Map([...foundations, ['bloomery', 1]]),
        ...over,
      });

    it('orders a mine for an ore shortfall when no mine stands', () => {
      const decisions = plan(new Council(42), oreBoard());
      expect(ordered(decisions)).toContain('build-mine');
      const mine = decisions.find((d) => d.projectId === 'build-mine')!;
      expect(mine.buildingTypeId).toBe('mine');
      expect(mine.decision).toMatch(/ironOre/);
    });

    it('orders no second mine while one stands or is underway', () => {
      const standing = oreBoard({ standing: new Map([...foundations, ['bloomery', 1], ['mine', 1]]) });
      expect(ordered(plan(new Council(42), standing))).not.toContain('build-mine');
      const underway = oreBoard({ underway: new Map([['mine', 1]]) });
      expect(ordered(plan(new Council(42), underway))).not.toContain('build-mine');
    });
  });

  it("writes one chronicle line for all of a month's deferrals, naming each project once", () => {
    const council = new Council(42);
    // Foundations stand, so the workshops all compete for the budget in hand;
    // clothing and cloth both want a tailor, which must be named only once.
    const stocks = new Map([...campBoard().stocks, ['cloth', 0]]);
    const consumption = new Map([...campBoard().consumptionPerMonth, ['cloth', 1]]);
    const board = campBoard({ standing: foundations, stocks, consumptionPerMonth: consumption });
    const decisions = plan(council, board);
    const deferred = decisions.filter((d) => d.type === 'deferral');
    expect(deferred).toHaveLength(1);
    const names = deferred[0].decision.match(/^Defer (.+): planning budget spent for now$/)![1].split(', ');
    expect(names.length).toBeGreaterThan(2);
    expect(names).toContain('tailor');
    expect(new Set(names).size).toBe(names.length);
    expect(deferred[0].reasons).toHaveLength(names.length);
    names.forEach((name, i) => expect(deferred[0].reasons[i]).toMatch(new RegExp(`^${name} costs \\d+ budget`)));
    // Planning twice in one month (a reload, a second caller) adds no new line.
    const again = plan(council, board);
    expect(again.filter((d) => d.type === 'deferral')).toHaveLength(0);
    const lines = council.chronicle().filter((e) => e.type === 'deferral');
    expect(lines).toHaveLength(1);
    expect(lines[0].decision).toBe(deferred[0].decision);
  });

  it('a new month gets its own deferral line', () => {
    const council = new Council(42);
    plan(council, campBoard());
    plan(council, campBoard({ month: 1, tick: 43200 }));
    expect(council.chronicle().filter((e) => e.type === 'deferral')).toHaveLength(2);
  });

  it('puts two buildings ordered in the same month on separate tiles', () => {
    const candidates: Tile[] = [];
    for (let x = 0; x < 8; x++) {
      for (let y = 0; y < 8; y++) {
        candidates.push({
          x,
          y,
          elevation: 0.1,
          terrain: 'grass',
          river: false,
          lake: false,
          fertility: 0.5,
          moisture: 0.5,
          forestDensity: 0,
          forestAge: 0,
          deposit: 'none',
          meadow: false,
          wildFood: false,
        } as Tile);
      }
    }
    const context: SiteContext = {
      homes: [{ x: 3, y: 3 }],
      storage: [{ x: 3, y: 3 }],
      resources: [],
      roads: new Set(),
      buildings: [],
      canPave: () => true,
      purpose: 'house',
      candidates,
    };
    const council = new Council(42);
    const board = campBoard();
    const built = council
      .act(board.tick, board, council.prioritise(council.assess(board), board), context)
      .filter((d) => d.type === 'project' && d.site);
    expect(built.map((d) => d.projectId)).toEqual(['build-house', 'build-hunterLodge']);
    const tiles = built.map((d) =>
      buildingType(d.buildingTypeId!).footprint.map((f) => `${d.site!.x + f.dx},${d.site!.y + f.dy}`),
    );
    expect(tiles[0].filter((t) => tiles[1].includes(t))).toEqual([]);
  });

  it('seed 42: the first three orders of the real settlement are housing, food and wood', () => {
    const world = generateWorld(42);
    const settlement = new Settlement(42, world);
    const council = new Council(42);
    const orders: string[] = [];
    for (let month = 0; month < 3 && orders.length < 3; month++) {
      const board = settlement.getBoardKnowledge();
      const decisions = council.act(
        settlement.getTickCount(),
        board,
        council.prioritise(council.assess(board), board),
        buildSiteContext(settlement, world),
      );
      for (const d of decisions) {
        if (d.type !== 'project') continue;
        settlement.applyProject(d);
        orders.push(d.buildingTypeId ?? d.projectId!);
      }
      for (let t = 0; t < TICKS_PER_MONTH; t++) settlement.tick();
    }
    const firstThree = orders.slice(0, 3);
    expect(firstThree.map((id) => buildingType(id).category).sort()).toEqual(['food', 'housing', 'wood']);
    expect(firstThree).not.toContain('bakery');
    expect(firstThree).not.toContain('townBoard');
  });
});

describe('council: a project declares its own planning rules', () => {
  /** A made-up project, raised as a civic demand ('civic-<project id>'). */
  const TERRACE = 'terrace';
  const DEMAND = [{ id: `civic-${TERRACE}`, severity: 1, reasons: ['the hillside lies bare'] }];
  const HUNGER = [{ id: 'food-shortfall', severity: 3, reasons: ['food runs out'] }];
  const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  /** A town with food enough, short of firewood, with hands for more farms. */
  function board(over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge {
    return {
      ...baseBoard(),
      consumptionPerMonth: new Map([
        ['food', 100],
        ['firewood', 100],
      ]),
      productionPerMonth: new Map([
        ['food', 1000],
        ['firewood', 50],
      ]),
      farms: { count: 1, workable: 5 },
      ...over,
    };
  }

  /** On which of ten days the council orders a project to meet `problems`. */
  function orderDays(b: TownBoardKnowledge, problems: typeof DEMAND, tuning: Partial<CouncilTuning>): number[] {
    const council = new Council(1, { ...TUNING, planningBudgetPerMonth: 300, ...tuning });
    return EVERY_DAY.filter((day) => council.act(day * 1440, b, problems).some((d) => d.type === 'project'));
  }
  const terraceDays = (plan: ProjectPlan, b: TownBoardKnowledge): number[] =>
    orderDays({ ...b, projects: { [TERRACE]: plan } }, DEMAND, { projectCost: new Map([[TERRACE, 1]]) });

  it('waits to see what a project brings when it declares nothing', () => {
    expect(terraceDays({}, board())).toEqual([0]);
  });

  it('orders it again at once while the resource it declares falls short', () => {
    expect(terraceDays({ reorderWhileShort: 'firewood', capAt: 'farms' }, board())).toEqual(EVERY_DAY);
  });

  it('waits once that resource covers the town, whatever else is short', () => {
    const warm = board({
      productionPerMonth: new Map([
        ['food', 0],
        ['firewood', 100],
      ]),
    });
    expect(terraceDays({ reorderWhileShort: 'firewood', capAt: 'farms' }, warm)).toEqual([0]);
  });

  it('orders none past the capacity it declares, and holds back none that declares no capacity', () => {
    const full = board({ farms: { count: 5, workable: 5 } });
    expect(terraceDays({ reorderWhileShort: 'firewood', capAt: 'farms' }, full)).toEqual([]);
    expect(terraceDays({ reorderWhileShort: 'firewood' }, full)).toEqual(EVERY_DAY);
  });

  it('waits when the board does not post that capacity: it cannot say there is room', () => {
    expect(terraceDays({ reorderWhileShort: 'firewood', capAt: 'farms' }, board({ farms: undefined }))).toEqual([0]);
  });

  it('expand-farming is ordered again while food falls short, up to the farms the town can work', () => {
    const hungry = board({ productionPerMonth: new Map([['food', 50]]) });
    expect(orderDays(hungry, HUNGER, {})).toEqual(EVERY_DAY);
    expect(orderDays(board(), HUNGER, {})).toEqual([0]);
    expect(orderDays({ ...hungry, farms: { count: 5, workable: 5 } }, HUNGER, {})).toEqual([]);
  });

  it('builds what a project declares, and waits for unfinished ones unless it counts from the order', () => {
    const three = board({ underway: new Map([['field', 3]]) });
    const orders = (plan: ProjectPlan, b: TownBoardKnowledge): CouncilDecision[] =>
      new Council(1, { ...TUNING, projectCost: new Map([[TERRACE, 1]]) }).act(
        0,
        { ...b, projects: { [TERRACE]: plan } },
        DEMAND,
      );
    expect(orders({ builds: 'field' }, board())[0]).toMatchObject({ projectId: TERRACE, buildingTypeId: 'field' });
    expect(orders({ builds: 'field' }, three)).toEqual([]);
    expect(orders({ builds: 'field', countsFromOrder: true }, three)).toHaveLength(1);
  });
});
