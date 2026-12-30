/**
 * The council's elders (BRIEF "Personalities: the council's style ... comes
 * from the traits of its elected elders, so different seeds play out
 * differently"): who is elected and why, what their traits make of the
 * council, and what a council of that temper orders.
 */
import { describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { Council, type CouncilDecision, type TownBoardKnowledge } from '../../src/sim/council.js';
import { holdElection } from '../../src/sim/council-meeting.js';
import { electElders, personalityOf, type Candidate } from '../../src/sim/elders.js';
import type { VillagerRecord } from '../../src/sim/genealogy.js';
import { chronicle, fastForward, init, load, save, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { childTraits, settlerTraits, TRAITS } from '../../src/sim/traits.js';
import { foundValley, tickValley, type Valley } from '../../src/sim/valley.js';
import { Villager, type TraitSet } from '../../src/sim/villager.js';

const SEATS = simData.council.elders.seats;
const EVEN: TraitSet = { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 };
/** Careful savers who work hard. */
const PLOUGHMEN: TraitSet = { diligence: 0.8, sociability: 0.3, bravery: 0.2, frugality: 0.8 };
/** Bold, open-handed, easygoing. */
const HUNTERS: TraitSet = { diligence: 0.2, sociability: 0.7, bravery: 0.8, frugality: 0.2 };
const DATE = { tick: 1, year: 0, month: 0 };

const person = (id: number, traits: TraitSet = EVEN, ageYears = 30): Candidate => ({
  id,
  name: `P${id}`,
  ageYears,
  traits,
});
const people = (n: number, traits: TraitSet): Candidate[] => Array.from({ length: n }, (_, id) => person(id, traits));

/** A council whose elders are all of one temper. */
function councilOf(traits: TraitSet): Council {
  const council = new Council(42);
  council.elect(DATE, people(6, traits));
  return council;
}

const camp = (over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge => ({
  tick: 0,
  year: 0,
  month: 0,
  season: 0,
  population: 8,
  stocks: new Map([['food', 2000]]),
  consumptionPerMonth: new Map([['food', 24]]),
  productionPerMonth: new Map([['food', 66]]),
  housingCapacity: 0,
  housingOccupied: 8,
  underway: new Map(),
  standing: new Map(),
  farms: { count: 2, workable: 9 },
  ...over,
});
const STANDING = 'woodenHouse field woodcutter well townBoard burialGround school chapel tradingPost tavern'.split(' ');
/** A town of 30 with its foundations and civic buildings. */
const settled = (over: Partial<TownBoardKnowledge> = {}): TownBoardKnowledge =>
  camp({
    population: 30,
    housingCapacity: 40,
    housingOccupied: 30,
    standing: new Map(STANDING.map((id) => [id, 1])),
    ...over,
  });
const orders = (council: Council, board: TownBoardKnowledge): CouncilDecision[] =>
  council
    .act(board.tick, board, council.prioritise(council.assess(board), board))
    .filter((decision) => decision.type === 'project');
const ids = (council: Council, board: TownBoardKnowledge): string[] =>
  orders(council, board).map((decision) => decision.projectId!);

describe('an election', () => {
  it('goes to whom the voters find most like themselves', () => {
    const voters = [person(0, PLOUGHMEN), person(1, HUNTERS), person(2, PLOUGHMEN), person(3, PLOUGHMEN)];
    const [seat] = electElders(voters, [], 1);
    expect(seat.candidate.traits).toEqual(PLOUGHMEN);
    expect(seat.votes).toBeGreaterThan(voters.length / 2);
  });

  it('nobody votes for themselves: of two people each has the vote of the other', () => {
    expect(electElders([person(0), person(1)], [], 1)[0]).toMatchObject({ votes: 1, voters: 2 });
  });

  it('prefers years among equals', () => {
    expect(electElders([person(0), person(1, EVEN, 55), person(2)], [], 1)[0].candidate.id).toBe(1);
  });

  it('does not depend on the order the people are listed in', () => {
    const town = Array.from({ length: 12 }, (_, id) => person(id, settlerTraits(3, id), 18 + id));
    const winners = (list: Candidate[]): number[] => electElders(list, [], SEATS).map((s) => s.candidate.id);
    expect(winners([...town].reverse())).toEqual(winners(town));
  });

  it('seats a lone survivor, and nobody in an empty town', () => {
    expect(electElders([person(4)], [], SEATS).map((s) => s.candidate.id)).toEqual([4]);
    expect(electElders([], [], SEATS)).toEqual([]);
  });
});

describe('the elders make the council', () => {
  it('of the even-tempered, the council every town had before', () => {
    expect(personalityOf([{ traits: EVEN }])).toEqual({ caution: 0.5, expansionism: 0.5, farmingFirst: 0.5 });
  });

  it('of careful savers one that is cautious and farms, of the bold one that expands and hunts', () => {
    const plough = personalityOf([{ traits: PLOUGHMEN }]);
    expect(plough.caution).toBeCloseTo(0.8);
    expect(plough.farmingFirst).toBeCloseTo(0.8);
    expect(plough.expansionism).toBeCloseTo(0.25);
    const hunt = personalityOf([{ traits: HUNTERS }]);
    expect(hunt.caution).toBeCloseTo(0.2);
    expect(hunt.farmingFirst).toBeCloseTo(0.2);
    expect(hunt.expansionism).toBeCloseTo(0.75);
  });

  it('and the chronicle says who won, with how many votes, and what council that makes', () => {
    const council = new Council(1);
    const decision = council.elect({ tick: 1440, year: 2, month: 5 }, people(5, PLOUGHMEN))!;
    expect(council.elders()).toHaveLength(SEATS);
    const [entry] = council.chronicle();
    expect(entry).toMatchObject({ type: 'election', tick: 1440, year: 2, month: 5, decision: decision.decision });
    expect(entry.villagerId).toBe(council.elders()[0].id);
    for (const { name } of council.elders()) expect(entry.decision).toContain(name);
    expect(entry.reasons).toHaveLength(SEATS + 1);
    expect(entry.reasons[0]).toMatch(/^P\d, aged 30, \d of 5 votes: hard-working, reserved, careful, thrifty$/);
    expect(entry.reasons.at(-1)).toMatch(/cautious, content with a small town, farming-first/);
  });

  it('for life: a death frees that seat alone', () => {
    const council = new Council(1);
    const town = Array.from({ length: 8 }, (_, id) => person(id, settlerTraits(5, id)));
    council.elect(DATE, town);
    const [dead, ...rest] = council.elders();
    expect(council.elect({ ...DATE, tick: 2 }, town)).toBeNull();

    const survivors = town.filter((p) => p.id !== dead.id);
    const decision = council.elect({ ...DATE, tick: 3 }, survivors)!;
    expect(decision.decision).toContain(`in place of ${dead.name}`);
    expect(council.elders()).toHaveLength(SEATS);
    expect(council.elders()).toEqual(expect.arrayContaining([...rest]));
    expect(council.elders().map((e) => e.id)).not.toContain(dead.id);
    expect(council.chronicle()).toHaveLength(2);
  });

  it('until nobody is left to sit on it', () => {
    const council = councilOf(PLOUGHMEN);
    expect(council.elect({ ...DATE, tick: 2 }, [])).toBeNull();
    expect(council.elders()).toEqual([]);
  });

  it('and it changes its ways when they change', () => {
    const council = councilOf(PLOUGHMEN);
    expect(ids(council, camp())).toContain('expand-farming');
    council.elect(
      { ...DATE, tick: 2 },
      [10, 11, 12, 13].map((id) => person(id, HUNTERS)),
    );
    const nextYear = camp({ tick: 360 * TICKS_PER_DAY });
    expect(ids(council, nextYear)).toContain('build-hunterLodge');
  });
});

describe('two sets of elders order different projects', () => {
  it('a farming council opens the camp with a field, a hunting one with a lodge', () => {
    expect(ids(councilOf(PLOUGHMEN), camp())).toEqual(['build-house', 'expand-farming']);
    expect(ids(councilOf(HUNTERS), camp())).toEqual(['build-house', 'build-hunterLodge']);
    expect(ids(councilOf(EVEN), camp())).toEqual(['build-house', 'build-hunterLodge']);
  });

  it('and says whose wish the field was', () => {
    const field = orders(councilOf(PLOUGHMEN), camp()).find((d) => d.projectId === 'expand-farming')!;
    expect(field.decision).toMatch(/elders put farming before hunting/);
    expect(field.reasons.join(' ')).not.toMatch(/game|hunt/);
  });

  it('a farming council with more fields than hands builds the lodge', () => {
    const board = camp({ farms: { count: 9, workable: 9 } });
    expect(ids(councilOf(PLOUGHMEN), board)).toEqual(['build-house', 'build-hunterLodge']);
  });

  it('an expansionist council builds houses before the town is full, another waits', () => {
    const nearlyFull = settled({ housingCapacity: 38 }); // 79% full
    expect(ids(councilOf(HUNTERS), nearlyFull)).toContain('build-house');
    expect(ids(councilOf(EVEN), nearlyFull)).not.toContain('build-house');
    expect(ids(councilOf(PLOUGHMEN), nearlyFull)).not.toContain('build-house');
  });

  it('a cautious council wants more in store than a bold one', () => {
    const board = settled({
      stocks: new Map([['firewood', 100]]),
      consumptionPerMonth: new Map([['firewood', 60]]),
    });
    const short = (traits: TraitSet): number => councilOf(traits).assess(board)[0].shortfallKg;
    expect(short(PLOUGHMEN)).toBeGreaterThan(short(EVEN));
    expect(short(EVEN)).toBeGreaterThan(short(HUNTERS));
  });

  it('in a lean year one sows before it saves on anything else, the other goes for the wild food', () => {
    const lean = settled({
      stocks: new Map([['food', 200]]),
      consumptionPerMonth: new Map([['food', 90]]),
      productionPerMonth: new Map([['food', 30]]),
      gatheringSite: () => ({ x: 1, y: 1 }),
    });
    const rank = (traits: TraitSet, id: string): number => {
      const council = councilOf(traits);
      return council.prioritise(council.assess(lean), lean).find((p) => p.id === id)!.severity;
    };
    expect(rank(PLOUGHMEN, 'food-shortfall')).toBeGreaterThan(rank(HUNTERS, 'food-shortfall'));
    expect(rank(HUNTERS, 'gather-fisherHut')).toBeGreaterThan(rank(PLOUGHMEN, 'gather-fisherHut'));
  });

  it('but no temper puts anything before a town that starves', () => {
    const starving = settled({
      stocks: new Map([['food', 10]]),
      consumptionPerMonth: new Map([['food', 90]]),
      productionPerMonth: new Map([['food', 0]]),
      gatheringSite: () => ({ x: 1, y: 1 }),
    });
    for (const traits of [PLOUGHMEN, HUNTERS, EVEN]) expect(ids(councilOf(traits), starving)[0]).toBe('expand-farming');
  });
});

describe('the elders in a save', () => {
  it('come back with their temper: the loaded council orders the same', () => {
    for (const traits of [PLOUGHMEN, HUNTERS]) {
      const council = councilOf(traits);
      const loaded = new Council(42);
      loaded.setState(JSON.parse(JSON.stringify(council.getState())));
      expect(loaded.elders()).toEqual(council.elders());
      expect(loaded.chronicle()).toEqual(council.chronicle());
      expect(ids(loaded, camp())).toEqual(ids(council, camp()));
    }
  });

  it('are absent from a save made before elections: that town elects its own', () => {
    const { elders: _none, ...old } = new Council(42).getState();
    const council = councilOf(PLOUGHMEN);
    council.setState(old);
    expect(council.elders()).toEqual([]);
    expect(ids(council, camp())).toContain('build-hunterLodge');
    expect(council.elect(DATE, people(4, HUNTERS))).not.toBeNull();
  });

  it.each([
    ['not a list', 'x'],
    ['more than there are seats', Array.from({ length: SEATS + 1 }, (_, id) => ({ id, name: 'A', traits: EVEN }))],
    ['nobody', [null]],
    ['an elder twice', [0, 0].map((id) => ({ id, name: 'A', traits: EVEN }))],
    ['no villager id', [{ id: -1, name: 'A', traits: EVEN }]],
    ['no name', [{ id: 1, traits: EVEN }]],
    ['a trait missing', [{ id: 1, name: 'A', traits: { ...EVEN, bravery: undefined } }]],
    ['a trait out of range', [{ id: 1, name: 'A', traits: { ...EVEN, bravery: 7 } }]],
  ])('are refused when malformed (%s), changing nothing', (_what, elders) => {
    const council = councilOf(PLOUGHMEN);
    const before = council.getState();
    expect(() => council.setState({ ...before, elders } as never)).toThrow(/council\.setState: elder/);
    expect(council.getState()).toEqual(before);
  });
});

describe('traits', () => {
  it('differ between settlers and between seeds, and are the same every time', () => {
    const { traitMin, traitMax } = simData.villager;
    const all = [1, 2].flatMap((seed) => Array.from({ length: 8 }, (_, id) => settlerTraits(seed, id)));
    expect(new Set(all.map((t) => JSON.stringify(t))).size).toBe(all.length);
    for (const value of all.flatMap((t) => Object.values(t))) {
      expect(value).toBeGreaterThanOrEqual(traitMin);
      expect(value).toBeLessThanOrEqual(traitMax);
    }
    expect(settlerTraits(1, 3)).toEqual(all[3]);
  });

  it('come from both parents: near the middle between them, not the same for two siblings', () => {
    const siblings = [20, 21, 22].map((id) => childTraits(1, id, PLOUGHMEN, HUNTERS));
    for (const child of siblings)
      for (const trait of TRAITS) {
        const middle = (PLOUGHMEN[trait] + HUNTERS[trait]) / 2;
        expect(Math.abs(child[trait] - middle)).toBeLessThanOrEqual(simData.villager.traitDrift + 1e-9);
      }
    expect(siblings[0]).not.toEqual(siblings[1]);
  });
});

describe('in the game', () => {
  const villager = ({ settlement }: Valley, id: number): Villager => {
    const { world, entityOf } = settlement.agentView();
    return world.getComponent(entityOf(id)!, Villager)!;
  };
  const tickTo = (valley: Valley, tick: number): CouncilDecision[] => {
    const out: CouncilDecision[] = [];
    while (valley.settlement.getTickCount() < tick) out.push(...tickValley(valley).map((o) => o.decision));
    return out;
  };
  const elderIds = ({ council }: Valley): number[] => council.elders().map((e) => e.id);

  it('the settlers elect their elders on the first tick, before the council orders anything', () => {
    const valley = foundValley(42);
    const decisions = tickTo(valley, 1);
    expect(decisions.map((d) => d.type).slice(0, 2)).toEqual(['election', 'project']);
    expect(elderIds(valley)).toHaveLength(SEATS);
    for (const { id, name, traits } of valley.council.elders())
      expect(villager(valley, id)).toMatchObject({ name, traits });
  });

  it('an elder who dies is replaced as the day turns, by someone alive', () => {
    const valley = foundValley(42);
    tickTo(valley, 1);
    const [gone] = elderIds(valley);
    villager(valley, gone).dead = true;
    expect(tickTo(valley, TICKS_PER_DAY).filter((d) => d.type === 'election')).toHaveLength(1);
    expect(elderIds(valley)).toHaveLength(SEATS);
    expect(elderIds(valley)).not.toContain(gone);
    for (const id of elderIds(valley)) expect(villager(valley, id).dead).toBe(false);
  });

  it('children neither sit on the council nor vote', () => {
    const valley = foundValley(42);
    for (let id = 2; id < valley.settlement.getPopulation(); id++) villager(valley, id).ageYears = 9;
    const [election] = holdElection(valley.council, valley.settlement);
    expect(elderIds(valley).sort()).toEqual([0, 1]);
    expect(election.reasons[0]).toMatch(/1 of 2 votes/);
  });

  it('a land without settlers elects nobody', () => {
    const valley = foundValley(42, { settlers: 0 });
    expect(tickTo(valley, 1).filter((d) => d.type === 'election')).toEqual([]);
  });

  it('a save brings the elders into a game of another seed, and nobody is elected anew', async () => {
    init(4);
    tick();
    const elders = ww.council!.elders();
    const told = chronicle();
    expect(told[0].type).toBe('election');
    const bytes = await save();
    init(0);
    tick();
    expect(ww.council!.elders()).not.toEqual(elders);
    await load(bytes);
    expect(ww.council!.elders()).toEqual(elders);
    expect(chronicle()).toEqual(told);
    fastForward(TICKS_PER_DAY);
    expect(chronicle().filter((e) => e.type === 'election')).toHaveLength(1);
  });

  it('a child born in town takes after both parents', () => {
    const valley = foundValley(42);
    const { settlement } = valley;
    const born = (): VillagerRecord | undefined => settlement.getGenealogyRecords().find((r) => r.mother !== null);
    while (!born() && settlement.getTickCount() < 2 * TICKS_PER_YEAR) tickValley(valley);
    const { id, mother, father } = born()!;
    const parents = [mother!, father!].map((parent) => villager(valley, parent).traits);
    expect(villager(valley, id).traits).toEqual(childTraits(42, id, parents[0], parents[1]));
  }, 120_000);

  it('different seeds open with different orders', () => {
    const openings = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
      tickTo(foundValley(seed), 1)
        .filter((d) => d.type === 'project')
        .map((d) => d.projectId)
        .join(),
    );
    expect(new Set(openings).size).toBeGreaterThan(1);
  });
});
