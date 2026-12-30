import { describe, expect, it } from 'vitest';
import { Council, type CouncilDecision, type CouncilState, type TownBoardKnowledge } from '../../src/sim/council.js';
import { freeBuilders, holdCouncil, type CouncilTown } from '../../src/sim/council-meeting.js';
import simData from '../../data/tuning.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import type { World } from '../../src/sim/worldgen.js';

const LAND = { width: 0, height: 0, tiles: [] } as unknown as World;
const COSTS = new Map([
  ['build-house', 6],
  ['build-hunterLodge', 4],
  ['woodcutter', 5],
  ['well', 4],
  ['repair', 1],
  ['demolish', 1],
]);

/** A camp of eight whose ordered sites stay open until the test finishes them. */
class Camp implements CouncilTown {
  day = 0;
  population = 8;
  burning = false;
  damaged: NonNullable<TownBoardKnowledge['damagedBuildings']> = [];
  readonly underway = new Map<string, number>();
  readonly standing = new Map<string, number>();
  buildings: Array<{ x: number; y: number; typeId: string }> = [];
  constructor(readonly council = new Council(1, { planningBudgetPerMonth: 30, projectCost: COSTS })) {}

  getTickCount = (): number => this.day * TICKS_PER_DAY;
  getBuildings = (): Array<{ x: number; y: number; typeId: string }> => this.buildings;
  getRoadTiles = (): Set<string> => new Set();
  getCamp = (): { x: number; y: number } => ({ x: 0, y: 0 });
  getBuiltTiles = (): Set<number> => new Set();
  getTakenTiles = (): Set<number> => new Set();
  getBoardKnowledge = (): TownBoardKnowledge => ({
    tick: this.getTickCount(),
    year: 0,
    month: Math.floor(this.day / 30),
    season: 0,
    population: this.population,
    stocks: new Map([['food', 2000]]),
    consumptionPerMonth: new Map([['food', 24]]),
    productionPerMonth: new Map([['food', 66]]),
    housingCapacity: 12,
    housingOccupied: 8,
    underway: this.underway,
    standing: this.standing,
    damagedBuildings: this.damaged,
    burning: this.burning,
  });

  /** Ask the council on `day`; what it orders goes under way. */
  ask(day: number): CouncilDecision[] {
    this.day = day;
    const decisions = holdCouncil(this.council, this, LAND);
    for (const { buildingTypeId, projectId } of decisions) {
      if (buildingTypeId && projectId !== 'repair')
        this.underway.set(buildingTypeId, (this.underway.get(buildingTypeId) ?? 0) + 1);
    }
    return decisions;
  }

  finishSites(): void {
    for (const [id, n] of this.underway) this.standing.set(id, (this.standing.get(id) ?? 0) + n);
    this.underway.clear();
  }
}

const ordered = (decisions: CouncilDecision[]): string[] =>
  decisions.flatMap((d) => (d.type === 'project' ? [d.projectId!] : []));

describe('council meetings', () => {
  it('spends its reserve on the opening, then orders each next building on the day it can pay for it', () => {
    const camp = new Camp();
    expect(ordered(camp.ask(0))).toEqual(['build-house', 'build-hunterLodge']);
    camp.finishSites();
    const orders: Array<[number, string]> = [];
    for (let day = 1; day <= 12; day++) {
      for (const id of ordered(camp.ask(day))) orders.push([day, id]);
      camp.finishSites();
    }
    // 30 a month is 1 a day: the woodcutter costs 5, the well 4 more.
    expect(orders).toEqual([
      [5, 'woodcutter'],
      [9, 'well'],
    ]);
  });

  it('meets once a week when no order is waiting', () => {
    const camp = new Camp();
    for (const id of ['woodenHouse', 'hunterLodge', 'woodcutter', 'well']) camp.standing.set(id, 1);
    const metOn: number[] = [];
    for (let day = 0; day <= 21; day++) {
      camp.ask(day);
      if (camp.council.lastMeeting()!.tick === camp.getTickCount()) metOn.push(day);
    }
    expect(metOn).toEqual([0, 7, 14, 21]);
  });

  it('opens no more sites than it has builders, and orders the next as soon as one is finished', () => {
    const camp = new Camp();
    camp.population = 2; // one of the two can be spared
    expect(ordered(camp.ask(0))).toEqual(['build-house']);
    for (let day = 1; day <= 9; day++) expect(ordered(camp.ask(day)), `day ${day}`).toEqual([]);
    const deferral = camp.council.chronicle().find((e) => e.type === 'deferral')!;
    expect(deferral.decision).toBe('Defer build-hunterLodge, woodcutter, well: every spare builder is on a site');
    expect(deferral.reasons[0]).toMatch(/every builder the town can spare is on a site: no food building/);
    camp.finishSites();
    expect(ordered(camp.ask(10))).toEqual(['build-hunterLodge']);
  });

  it('leaves burnt buildings alone until the fire is out: one repaired beside it burns again', () => {
    const camp = new Camp();
    camp.damaged = [{ x: 5, y: 5, typeId: 'woodenHouse', condition: 0.2, repairOrdered: false }];
    camp.burning = true;
    expect(ordered(camp.ask(0))).not.toContain('repair');
    camp.burning = false;
    expect(ordered(camp.ask(7))).toContain('repair');
  });

  it('saves up for a put-off order through a long queue of repairs, which still get their weekly share', () => {
    const camp = new Camp();
    camp.population = 40;
    camp.damaged = Array.from({ length: 30 }, (_, x) => ({
      x,
      y: 3,
      typeId: 'woodenHouse',
      condition: 0.2,
      repairOrdered: false,
    }));
    const built: number[] = [];
    const repaired: number[] = [];
    for (let day = 0; day <= 21; day++) {
      for (const decision of camp.ask(day)) {
        if (decision.projectId === 'repair') {
          repaired.push(day);
          camp.damaged = camp.damaged.filter((b) => b.x !== decision.site!.x);
        } else if (decision.type === 'project') built.push(day);
      }
      camp.finishSites();
    }
    expect(built[0]).toBeLessThanOrEqual(10);
    expect(repaired.filter((day) => day >= 7 && day <= 16).length).toBeGreaterThan(0);
  });

  it('never says a project costs what remains: the budget in hand is rounded down', () => {
    const council = new Council(1, { planningBudgetPerMonth: 30, projectCost: new Map([['woodcutter', 5]]) });
    const camp = new Camp(council);
    council.setState({ ...council.getState(), lastMeeting: { tick: 0, budget: 4.96, waitingFor: null } });
    const board = camp.getBoardKnowledge();
    council.act(0, board, council.prioritise(council.assess(board), board));
    const reasons = council
      .chronicle()
      .flatMap((e) => e.reasons)
      .join('\n');
    expect(reasons).toContain('woodcutter costs 5 budget, only 4.9 remains');
  });

  it('counts children out and repairs in when it counts free builders', () => {
    const camp = new Camp();
    expect(freeBuilders(camp.getBoardKnowledge())).toBe(4);
    expect(freeBuilders({ ...camp.getBoardKnowledge(), children: 4 })).toBe(2);
    const damaged = { x: 1, y: 1, typeId: 'mill', condition: 0.2 };
    camp.damaged = [
      { ...damaged, repairOrdered: true },
      { ...damaged, x: 9, repairOrdered: false },
    ];
    expect(freeBuilders(camp.getBoardKnowledge())).toBe(3);
  });

  it('saves up for the most urgent order instead of spending on a cheaper one', () => {
    const camp = new Camp();
    camp.ask(0);
    camp.finishSites();
    // On day 4 the well (4) could be paid for, but the woodcutter (5) is more urgent.
    camp.ask(4);
    camp.day = 4;
    const board = camp.getBoardKnowledge();
    const decisions = camp.council.act(board.tick, board, camp.council.prioritise(camp.council.assess(board), board));
    expect(ordered(decisions)).toEqual([]);
    expect(camp.council.lastMeeting()).toMatchObject({ budget: 4, waitingFor: 5 });
  });

  it('never saves up more than its reserve', () => {
    const camp = new Camp();
    for (const id of ['woodenHouse', 'hunterLodge', 'woodcutter', 'well']) camp.standing.set(id, 1);
    camp.ask(0);
    camp.ask(300);
    expect(camp.council.lastMeeting()!.budget).toBe(10);
  });

  it('can save up for every project there is: a dearer one would block all orders behind it', () => {
    const { projectCost, planningReserve } = simData.council;
    expect(Object.entries(projectCost).filter(([, cost]) => cost > planningReserve)).toEqual([]);
  });

  it('demolishes at most once a month, however often it meets', () => {
    const camp = new Camp();
    // A town that wants for nothing pulls down its remotest building.
    for (const id of ['woodenHouse', 'hunterLodge', 'woodcutter', 'well', 'townBoard']) camp.standing.set(id, 1);
    camp.buildings = [{ x: 9, y: 9, typeId: 'mill' }];
    const days: number[] = [];
    for (let day = 0; day <= 35; day++) if (ordered(camp.ask(day)).includes('demolish')) days.push(day);
    expect(days).toEqual([0, 35]);
  });
});

describe('council meetings across a save', () => {
  const running = (): Camp => {
    const camp = new Camp();
    camp.ask(0);
    camp.finishSites();
    camp.ask(3);
    return camp;
  };
  const loadedFrom = (state: CouncilState): Camp => {
    const camp = new Camp();
    camp.finishSites();
    camp.council.setState(structuredClone(state));
    for (const id of ['woodenHouse', 'hunterLodge']) camp.standing.set(id, 1);
    return camp;
  };

  it('keeps its budget and what it waits for: the loaded council orders on the same day', () => {
    const camp = running();
    const loaded = loadedFrom(camp.council.getState());
    for (let day = 4; day <= 20; day++) expect(loaded.ask(day), `day ${day}`).toEqual(camp.ask(day));
    expect(loaded.council.getState()).toEqual(camp.council.getState());
    expect(ordered(camp.council.chronicle() as unknown as CouncilDecision[])).toContain('woodcutter');
  });

  it('takes up a save from when the council met once a month', () => {
    const { lastMeeting: _, ...old } = running().council.getState();
    const loaded = loadedFrom({ ...old, activeProjects: [['build-house', 2]] });
    expect(ordered(loaded.ask(31))).toEqual(['woodcutter', 'well']);
  });

  it('keeps waiting on the projects an older save counted in meetings, not ticks', () => {
    const { lastMeeting: _, ...old } = running().council.getState();
    const order = {
      decision: 'Council orders build-house',
      type: 'project' as const,
      reasons: [],
      tick: 1,
      year: 0,
      month: 0,
      projectId: 'build-house',
    };
    const loaded = loadedFrom({ ...old, entries: [order], activeProjects: [['build-house', 1]] });
    loaded.standing.delete('woodenHouse');
    expect(ordered(loaded.ask(32))).not.toContain('build-house');
    expect(ordered(loaded.ask(67))).toContain('build-house');
  });

  it('rejects a malformed last meeting and changes nothing', () => {
    const { council } = running();
    const before = council.getState();
    for (const lastMeeting of [
      7,
      {},
      { tick: NaN, budget: 1, waitingFor: null },
      { tick: 1, budget: -1, waitingFor: null },
      { tick: 1, budget: 1, waitingFor: 'x' },
    ]) {
      expect(() => council.setState({ ...before, entries: [], lastMeeting } as unknown as CouncilState)).toThrow(
        RangeError,
      );
    }
    expect(council.getState()).toEqual(before);
  });
});
