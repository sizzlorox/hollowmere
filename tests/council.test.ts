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

function decisionsOfType(
  decisions: CouncilDecision[],
  type: ChronicleEntry['type'],
): CouncilDecision[] {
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
      expect(
        entries.some(
          (e) => e.decision === decision.decision && e.type === decision.type,
        ),
      ).toBe(true);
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
    const second = council.act(
      nextMonth.tick,
      nextMonth,
      council.prioritise(council.assess(nextMonth), nextMonth),
    );
    const newProjects = decisionsOfType(second, 'project').filter(
      (p) => p.projectId === 'expand-farming',
    );
    expect(newProjects.length).toBe(0);
  });

  it('does not order a new food project when the board reports healthy stocks', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const knowledge = shortfallBoard();
    const first = council.act(
      knowledge.tick,
      knowledge,
      council.prioritise(council.assess(knowledge), knowledge),
    );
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

describe('council: personalities from elders\' traits', () => {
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
      homes: [],
      storage: [],
      resources: [],
      roads: new Set(),
      buildings: [],
      candidates: [],
      purpose: 'field',
    });
    expect(score.score).toBe(0);
    expect(score.reasons.some((r) => r.toLowerCase().includes('water'))).toBe(
      true,
    );
  });

  it('scores a fertile, roadside field site above zero with explanatory reasons', () => {
    const council = new Council(7, TUNING, CAUTIOUS);
    const score = council.scoreSite(
      tile({ fertility: 0.9, terrain: 'grass' }),
      {
        homes: [{ x: 12, y: 21 }],
        storage: [{ x: 11, y: 20 }],
        resources: [{ x: 8, y: 18 }],
        roads: new Set(['10,21', '9,20']),
        buildings: [{ x: 30, y: 40 }],
        candidates: [],
        purpose: 'field',
      },
    );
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

  function siteContext(
    candidates: Array<{ x: number; y: number; fertility: number }>,
    buildings: Array<{ x: number; y: number }> = [],
    roads: Set<string> = new Set(),
  ): SiteContext {
    return {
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

    const build = decisionsOfType(decisions, 'project').find(
      (p) => p.projectId === 'build-house',
    );
    expect(build!.roadTiles).toContain('1,2');
    expect(build!.roadTiles).toContain('2,2');
    expect(build!.roadTiles).toContain('2,3');
    expect(build!.roadTiles).toContain('2,4');
  });

  it('every returned project decision has a matching chronicle entry with reasons', () => {
    const council = new Council(7, housingTuning, CAUTIOUS);
    const knowledge = crowdedBoard();
    const forecasts = council.assess(knowledge);
    const problems = council.prioritise(forecasts, knowledge);
    const decisions = council.act(
      knowledge.tick,
      knowledge,
      problems,
      siteContext([{ x: 2, y: 2, fertility: 0.5 }]),
    );

    const entries = council.chronicle();
    for (const decision of decisions) {
      const entry = entries.find(
        (e) => e.decision === decision.decision && e.type === decision.type,
      );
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

    const demolish = decisionsOfType(decisions, 'project').find(
      (p) => p.projectId === 'demolish',
    );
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
      purpose: 'house',
      candidates: [],
    };
    // Same board without the damaged building: the council would demolish it.
    expect(new Council(7, repairTuning).act(board.tick, healthyBoard(), [], context).some((d) => d.projectId === 'demolish')).toBe(true);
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
