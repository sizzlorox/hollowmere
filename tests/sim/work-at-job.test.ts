/**
 * devlog 24 bug 2: from year 1 every villager sat at home on 'work at job'
 * with Work: none. Once the founding sites were built, 'work at job' had no
 * destination (it only led to unfinished construction sites), no villager
 * ever got a workplace, and the skill "practised" was a hash of the entity id,
 * trained while standing at home.
 *
 * Seed 42 at day 495, 10:00: villagers must be out at a workplace, drawn in a
 * work pose, practising that workplace's skill.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import simData from '../../data/tuning.js';
import { init, tick, fastForward, save, load } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState, type SimRenderState } from '../../src/worker/render-state.js';
import { villagerAgent } from '../../src/worker/agent-detail.js';
import { villager, villagers, townEvents } from '../../src/worker/index.js';
import { inspectorHtml } from '../../src/ui/inspector.js';
import type { SimBindings } from '../../src/ui/types.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { NeedsComponent, Villager } from '../../src/sim/villager.js';
import { Building, buildingType, type BuildingState } from '../../src/sim/building.js';
import { ItemPile } from '../../src/sim/haul.js';
import { Position } from '../../src/sim/position.js';
import { SkillPracticeComponent, skillSpeedFactor } from '../../src/sim/skills-social.js';
import { actionAnimation } from '../../src/renderer/game-id.js';
import { assignJobs, jobSkillOf, LONELY_BELOW } from '../../src/sim/jobs.js';
import { buildingFrozen, ConstructionSystem } from '../../src/sim/construction.js';
import { bestSite } from '../../src/sim/council-site.js';
import { buildSiteContext } from '../../src/sim/site-context.js';
import { World } from '../../src/sim/ecs.js';
import { BASE_TICKS_PER_SECOND } from '../../src/worker/pacing.js';

const DAY = 495;
const HOUR = 10;

/** Chebyshev distance from (x, y) to the nearest tile of a building's footprint. */
function distanceToBuilding(x: number, y: number, workplace: number): number {
  const world = ww.settlement!.agentView().world;
  const b = world.getComponent(workplace, Building)!;
  const pos = world.getComponent(workplace, Position)!;
  let best = Infinity;
  for (const f of b.footprint) {
    best = Math.min(best, Math.max(Math.abs(pos.x + f.dx - x), Math.abs(pos.y + f.dy - y)));
  }
  return best;
}

describe('villagers work at a job in year 1 (seed 42)', () => {
  let frame: SimRenderState;

  beforeAll(async () => {
    await runToDay495();
    frame = renderState();
  }, 240_000);

  /** The ECS entity of a drawn villager (render ids are genealogy ids). */
  function entityOf(rv: { id: number }): number {
    return ww.settlement!.agentView().entityOf(rv.id)!;
  }

  /** Entities of the villagers drawn working at their own workplace right now. */
  function workingAtWorkplace(): number[] {
    const world = ww.settlement!.agentView().world;
    const out: number[] = [];
    for (const rv of frame.villagers) {
      if (rv.dead) continue;
      const v = world.getComponent(entityOf(rv), Villager)!;
      if (v.workplace === null) continue;
      if (rv.action !== 'work at job') continue;
      if (actionAnimation(rv.action, rv.work) === 'idle') continue;
      if (distanceToBuilding(rv.x, rv.y, v.workplace) > 1) continue;
      out.push(entityOf(rv));
    }
    return out;
  }

  it('at least 3 villagers stand at their workplace in a visible work pose', () => {
    expect(workingAtWorkplace().length).toBeGreaterThanOrEqual(3);
  });

  it('each worker practises the skill of its workplace, and it has risen above zero', () => {
    const world = ww.settlement!.agentView().world;
    const now = ww.settlement!.getTickCount();
    const workers = workingAtWorkplace();
    expect(workers.length).toBeGreaterThanOrEqual(3);
    for (const id of workers) {
      const v = world.getComponent(id, Villager)!;
      const b = world.getComponent(v.workplace!, Building)!;
      const skill = jobSkillOf(b.typeId, b.state);
      expect(skill).not.toBeNull();
      const rv = frame.villagers.find((r) => entityOf(r) === id)!;
      // A fisher or forager is drawn at its own work, not its skill's.
      const huts: Record<string, { work: string }> = simData.gathering.huts;
      expect(rv.work).toBe(b.state === 'active' ? (huts[b.typeId]?.work ?? skill) : skill);
      const practice = world.getComponent(id, SkillPracticeComponent)!;
      expect(now - practice.practicedAt[skill!]).toBeLessThanOrEqual(60);
      expect(v.skills[skill!]).toBeGreaterThan(0);
    }
  });

  it('the inspector names a workplace for working villagers', () => {
    const world = ww.settlement!.agentView().world;
    const named = frame.villagers.filter(
      (rv) => !rv.dead && world.getComponent(entityOf(rv), Villager)!.workplace !== null,
    );
    expect(named.length).toBeGreaterThanOrEqual(3);
  });
});

/**
 * A watched sequence is 25 s at 3x (frames t5s to t30s): 300 game minutes.
 * Whoever a viewer follows through it must be seen getting somewhere.
 *
 * Seen on seed 42 day 300 (winter): the builders of the planned tanner and
 * smithy hammered on frozen ground at 0% for the whole window, and every two
 * hours left the site with a load of hides or tools out of a workshop that did
 * not exist yet.
 */
const WINDOW_TICKS = 25 * 3 * 4;
const PRODUCTS: Readonly<Record<string, string>> = simData.workLoads.products;
/** A day that raises a house. */
const HOUSE_DAY = 96;
/** Day 300 is winter with two sites ordered; day 495 is the watched day of
 *  check-watch and app-day495-work. */
const DAYS = [HOUSE_DAY, 300, 495];
const watched = new Map<number, Watched>();
/** Winter midnights on which frost set in or lifted: the town saved minutes
 *  later, and the jobs it went on to work. */
const frostTurns: { day: number; bytes: Uint8Array; until: number; jobs: string }[] = [];

let run: Promise<void> | null = null;

/** Order a `typeId` where the council would put it. */
function order(typeId: string): void {
  const site = bestSite(buildingType(typeId), buildSiteContext(ww.settlement!, ww.currentWorld!), new Set())!;
  ww.settlement!.applyProject({
    decision: `build ${typeId}`,
    type: 'project',
    projectId: `build-${typeId}`,
    buildingTypeId: typeId,
    site,
    budgetSpent: 0,
    reasons: ['test'],
  });
}

/** Seed 42 up to day 495, 10:00, watching the earlier DAYS on the way (one
 *  run for the whole file: getting there is what costs). */
function runToDay495(): Promise<void> {
  return (run ??= (async () => {
    init(42);
    watched.set(HOUSE_DAY, watch(HOUSE_DAY));
    await saveNextFrostTurn(265); // autumn's end: frost sets in
    // The council has nothing left to order this winter: the two sites of the
    // sighting above are ordered here, once the frost has the ground.
    order('tanner');
    order('smithy');
    watched.set(300, watch(300));
    await saveNextFrostTurn(301); // it lifts, by spring at the latest
    fastForward(DAY * TICKS_PER_DAY + HOUR * 60);
  })());
}

/** Run on from `fromDay` to the next midnight that turns the frost, and save
 *  the town five minutes past it. */
async function saveNextFrostTurn(fromDay: number): Promise<void> {
  for (let day = fromDay; day < fromDay + 90; day++) {
    fastForward(day * TICKS_PER_DAY - 1);
    const before = frozenNow();
    const saved = day * TICKS_PER_DAY + 5;
    fastForward(saved);
    if (frozenNow() === before) continue;
    const bytes = await save();
    const until = saved + 5;
    fastForward(until);
    frostTurns.push({ day, bytes, until, jobs: jobsNow() });
    return;
  }
}

/** Whether today's weather stops building. */
function frozenNow(): boolean {
  const s = ww.settlement!.getState();
  return buildingFrozen({ season: Math.floor(s.month / 3), ...s.constructionWeather! });
}

/** Every living villager's workplace, by plot. */
function jobsNow(): string {
  const { world, genealogyOf } = ww.settlement!.agentView();
  const siteOf = new Map(ww.settlement!.getBuildingSites().map((b) => [b.entity, `${b.typeId}@${b.x},${b.y}`]));
  const living = [...world.query(Villager)].filter(([, v]) => !v.dead);
  return JSON.stringify(
    living.map(([e, v]) => [genealogyOf(e), v.workplace === null ? '-' : (siteOf.get(v.workplace) ?? 'camp')]),
  );
}

interface Watched {
  /** What each villager shows, tick by tick: tile, load and work bar. */
  looks: Map<number, Set<string>>;
  /** Ticks each villager is drawn at work. */
  workTicks: Map<number, number>;
  /** Ticks a builder is drawn at work on its site, and those of them on
   *  which the site did not advance. */
  buildTicks: number;
  stalledBuildTicks: number;
  /** Building ticks whose bar or inspector row is not the site's progress. */
  wrongBars: string[];
  /** Goods carried off a site that is not built yet. */
  phantomLoads: string[];
  finished: string[];
  unfinishedAtStart: string[];
}

/** Watch the town for a window from `day`, 10:00, every tick a frame. */
function watch(day: number): Watched {
  fastForward(day * TICKS_PER_DAY + HOUR * 60);
  const { world, entityOf } = ww.settlement!.agentView();
  const sites = (): [number, Building][] =>
    [...world.query(Building)].filter(([, b]) => b.wantsBuilder()).map(([e, b]) => [e, b]);
  const stateOf = (b: Building): string => `${b.state}:${b.progress}:${b.condition}`;
  const start = sites().map(([, b]) => b);
  const w: Watched = {
    looks: new Map(),
    workTicks: new Map(),
    buildTicks: 0,
    stalledBuildTicks: 0,
    wrongBars: [],
    phantomLoads: [],
    finished: [],
    unfinishedAtStart: start.map((b) => b.typeId),
  };
  let carrying = new Set<number>();
  for (let t = 0; t < WINDOW_TICKS; t++) {
    const before = new Map(sites().map(([e, b]) => [e, stateOf(b)]));
    tick();
    const villagers = renderState({ trees: false }).villagers.filter((v) => !v.dead);
    for (const v of villagers) {
      const workplace = world.getComponent(entityOf(v.id)!, Villager)!.workplace;
      const building = workplace === null ? undefined : world.getComponent(workplace, Building);
      const site = building?.wantsBuilder() ? building : undefined;
      if (site && v.carrying && !carrying.has(v.id) && v.carry === PRODUCTS[site.typeId]) {
        w.phantomLoads.push(`${v.name}: ${v.carry} from a ${site.state} ${site.typeId}`);
      }
      const looks = w.looks.get(v.id) ?? new Set();
      w.looks.set(v.id, looks.add(`${v.x},${v.y}|${v.carry ?? ''}|${v.workProgress?.toFixed(2) ?? ''}`));
      if (v.action !== 'work at job') continue;
      w.workTicks.set(v.id, (w.workTicks.get(v.id) ?? 0) + 1);
      if (!site || !before.has(workplace!)) continue;
      w.buildTicks++;
      if (before.get(workplace!) === stateOf(site)) w.stalledBuildTicks++;
      const agent = villagerAgent(v.id)!;
      const doing = site.state === 'planned' ? 'clearing the site' : 'under construction';
      if (v.workProgress !== site.progress || agent.workProgress !== site.progress || agent.siteWork !== doing) {
        w.wrongBars.push(
          `${v.name}: bar ${v.workProgress}, inspector ${agent.siteWork} ${agent.workProgress}; ${site.state} ${site.typeId} ${site.progress}`,
        );
      }
    }
    carrying = new Set(villagers.filter((v) => v.carrying).map((v) => v.id));
  }
  w.finished = start.filter((b) => b.state === 'active').map((b) => b.typeId);
  return w;
}

describe('a 25 s window at 3x shows every worker getting somewhere (seed 42)', () => {
  beforeAll(async () => {
    await runToDay495();
    watched.set(495, watch(495));
  }, 240_000);

  it('the windows are worth watching: a builder at work on the house day, sites waiting on day 300, 8+ workers on day 495', () => {
    expect(watched.get(HOUSE_DAY)!.buildTicks).toBeGreaterThan(60);
    expect(watched.get(300)!.unfinishedAtStart.length).toBeGreaterThan(0);
    expect(watched.get(495)!.workTicks.size).toBeGreaterThanOrEqual(8);
  });

  it.each(DAYS)('day %i: nobody at work looks the same all window (tile, load and work bar)', (day) => {
    const w = watched.get(day)!;
    for (const id of w.workTicks.keys()) expect(w.looks.get(id)!.size, `villager ${id}`).toBeGreaterThanOrEqual(10);
  });

  it.each(DAYS)('day %i: a builder drawn at work moves its site on, every tick', (day) => {
    const w = watched.get(day)!;
    expect(w.stalledBuildTicks, `of ${w.buildTicks} ticks building`).toBe(0);
  });

  it("a builder's bar is its site's progress, not a load that never comes", () => {
    expect(DAYS.flatMap((d) => watched.get(d)!.wrongBars.slice(0, 3))).toEqual([]);
  });

  it('nobody carries finished goods out of a workshop that is still a building site', () => {
    expect(DAYS.flatMap((d) => watched.get(d)!.phantomLoads)).toEqual([]);
  });

  it('the building queue advances: the house under way on the house day is finished in the window', () => {
    expect(watched.get(HOUSE_DAY)!.finished).toContain('woodenHouse');
  });
});

describe('frost stops building, so it posts no builder job', () => {
  const open = (): boolean => true;

  /** A world with a site at (10, 10), and one villager living beside it. */
  function siteAndSettler(state: BuildingState): { world: World; site: number; settler: number } {
    const world = new World();
    const site = world.createEntity();
    world.addComponent(site, Position, { x: 10, y: 10 });
    world.addComponent(site, Building, { typeId: 'tanner' }).state = state;
    const settler = world.createEntity();
    world.addComponent(settler, Position, { x: 12, y: 10 });
    world.addComponent(settler, Villager, {
      name: 'Test',
      sex: 'male',
      ageYears: 30,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 40,
      home: null,
      homeTile: [12, 10],
      workplace: null,
    });
    return { world, site, settler };
  }

  it.each(['planned', 'materials delivered'] as const)(
    'a %s site takes a builder in open weather and none in frost',
    (state) => {
      const { world, site, settler } = siteAndSettler(state);
      expect(assignJobs(world, open).get(settler)?.workplace).toBe(site);
      expect(assignJobs(world, open, undefined, undefined, true).has(settler)).toBe(false);
    },
  );

  it('a finished workshop keeps its workers in frost', () => {
    const { world, site, settler } = siteAndSettler('active');
    expect(assignJobs(world, open, undefined, undefined, true).get(settler)?.workplace).toBe(site);
  });

  it('building is frozen in winter at or below zero only', () => {
    expect(buildingFrozen({ season: 3, temperature: 0, precipitation: 0 })).toBe(true);
    expect(buildingFrozen({ season: 3, temperature: 1, precipitation: 3 })).toBe(false);
    expect(buildingFrozen({ season: 0, temperature: -2, precipitation: 0 })).toBe(false);
  });
});

describe('jobs follow the frost the same way in a loaded town (seed 42, winter)', () => {
  // Last in the file: loading replaces the world the other blocks read.
  it('a town saved just after a midnight that brought or lifted frost works the jobs of the run it was saved from', async () => {
    await runToDay495();
    expect(frostTurns).toHaveLength(2);
    for (const { day, bytes, until, jobs } of frostTurns) {
      await load(bytes);
      fastForward(until);
      expect(jobsNow(), `day ${day}`).toBe(jobs);
    }
  }, 240_000);
});

/**
 * Company comes from housemates, so a villager living alone ends up seeking it
 * every waking hour and never goes to work. The market still gave such a
 * villager the one builder's place of a site: in seed 1 the field ordered on
 * day 390 lay untouched for 30 days, in seed 7 a potter and a charcoal kiln.
 */
describe('queued houses and fields advance by a fixed amount per work tick until they are done', () => {
  const open = (): boolean => true;

  function addSettler(world: World, building: number, home: [number, number]): number {
    const e = world.createEntity();
    world.addComponent(e, Position, { x: home[0], y: home[1] });
    world.addComponent(e, Villager, {
      name: 'Test',
      sex: 'female',
      ageYears: 30,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 40,
      home: null,
      homeTile: home,
      workplace: null,
    });
    return e;
  }

  /** A site at (x, y) with all its materials already on the pile. */
  function addSite(world: World, typeId: string, x: number, y: number): number {
    const e = world.createEntity();
    world.addComponent(e, Position, { x, y });
    world.addComponent(e, Building, { typeId });
    const pile = world.addComponent(e, ItemPile);
    for (const [good, quantity] of buildingType(typeId).materials)
      pile.stacks.set(good, { quantity, spoilageTicks: 0 });
    return e;
  }

  it('the best builder is passed over while they seek company; the house and the field go from 0 to done in the expected ticks', () => {
    const world = new World();
    const house = addSite(world, 'woodenHouse', 10, 10);
    const field = addSite(world, 'field', 20, 10);
    const lonely = addSettler(world, 1, [11, 12]);
    const builders = [addSettler(world, 0.9, [40, 40]), addSettler(world, 0.9, [42, 40])];
    const effort = skillSpeedFactor(0.9) / skillSpeedFactor(1);
    const construction = new ConstructionSystem();
    const sites = [house, field].map((entity) => {
      const b = world.getComponent(entity, Building)!;
      return {
        entity,
        b,
        labour: buildingType(b.typeId).labourTicks,
        steps: { planned: [] as number[], 'under construction': [] as number[] },
        doneAt: 0,
      };
    });

    for (let t = 1; t <= 1000 && sites.some((s) => s.doneAt === 0); t++) {
      const jobs = assignJobs(world, open, undefined, undefined, false, new Set([lonely]));
      // The two who go to work are at their site; the lonely one stays home.
      for (const e of builders) {
        const job = jobs.get(e);
        if (job) Object.assign(world.getComponent(e, Position)!, { x: job.tile[0], y: job.tile[1] });
      }
      const before = sites.map(({ b }) => ({ state: b.state, progress: b.progress }));
      construction.tick(world, { season: 1, temperature: 18, precipitation: 0 });
      sites.forEach((s, i) => {
        const { state, progress } = before[i];
        if ((state === 'planned' || state === 'under construction') && s.b.state === state)
          s.steps[state].push(s.b.progress - progress);
        if (s.doneAt === 0 && s.b.state === 'active') s.doneAt = t;
      });
    }

    for (const s of sites) {
      // Clearing at 1/40 a tick for a master, one tick to take stock of the
      // materials, one to start, then labourTicks for a master.
      expect(s.doneAt, s.b.typeId).toBe(Math.ceil(40 / effort) + 2 + Math.ceil(s.labour / effort));
      for (const step of s.steps.planned) expect(step).toBeCloseTo(effort / 40, 10);
      for (const step of s.steps['under construction']) expect(step).toBeCloseTo(effort / s.labour, 10);
    }
  });

  it('even an unskilled villager from across the map goes before a lonely master next door', () => {
    const world = new World();
    const site = addSite(world, 'field', 10, 10);
    const lonely = addSettler(world, 1, [12, 10]);
    const unskilled = addSettler(world, 0, [60, 60]);
    expect(assignJobs(world, open, undefined, undefined, false, new Set([lonely])).get(unskilled)?.workplace).toBe(
      site,
    );
  });

  it('a villager seeking company still builds when nobody else is free', () => {
    const world = new World();
    const site = addSite(world, 'field', 10, 10);
    const lonely = addSettler(world, 0.5, [12, 10]);
    expect(assignJobs(world, open, undefined, undefined, false, new Set([lonely])).get(lonely)?.workplace).toBe(site);
  });
});

describe('a lonely master builder does not hold up the town (seed 42, day 1)', () => {
  /** Everyone's part in the scene: adults, by entity. */
  function adults(): [number, Villager][] {
    return [...ww.settlement!.agentView().world.query(Villager)].filter(
      ([, v]) => !v.dead && v.ageYears >= simData.lifecycle.childMaxYears,
    );
  }
  const needsOf = (e: number): NeedsComponent => ww.settlement!.agentView().world.getComponent(e, NeedsComponent)!;

  it('the house the council ordered and a queued field are both finished within two days', () => {
    init(42);
    tick();
    const settlement = ww.settlement!;
    const { world } = settlement.agentView();
    const master = adults()[0];
    master[1].skills.building = 1;
    needsOf(master[0]).social = 0;
    const house = [...world.query(Building)].find(([, b]) => b.typeId === 'woodenHouse')![1];
    expect(house.state).toBe('planned');
    const camp = settlement.getCampLayout()!;
    const site = { x: camp.tents[0].x + 8, y: camp.tents[0].y + 8 };
    settlement.applyProject({
      decision: 'sow',
      type: 'project',
      projectId: 'sow-grain',
      buildingTypeId: 'field',
      site,
      roadTiles: [],
      budgetSpent: 0,
      reasons: [],
    });
    const field = [...world.query(Building)].find(([, b]) => b.typeId === 'field')![1];
    fastForward(2 * TICKS_PER_DAY);
    expect([house.state, field.state]).toEqual(['active', 'active']);
  }, 60_000);

  it('a town saved mid-hour, just after its best builder grew lonely, keeps the builders of the run it was saved from', async () => {
    init(42);
    fastForward(10 * 60 - 1);
    const [first, second] = adults();
    first[1].skills.building = 1;
    second[1].skills.building = 0.8;
    // Half the hour's drift above the line at 10:00, so below it by 10:45.
    needsOf(first[0]).social = LONELY_BELOW + (simData.needs.decayPerDay.social / TICKS_PER_DAY) * 30;
    // A fresh order, so there is a builder's place to give at 10:00.
    ww.settlement!.applyProject({
      decision: 'sow',
      type: 'project',
      projectId: 'sow-grain',
      buildingTypeId: 'field',
      site: { x: first[1].homeTile[0] + 8, y: first[1].homeTile[1] + 8 },
      roadTiles: [],
      budgetSpent: 0,
      reasons: [],
    });
    fastForward(10 * 60);
    expect(ww.settlement!.agentView().world.getComponent(first[1].workplace!, Building)?.wantsBuilder()).toBe(true);
    fastForward(10 * 60 + 45);
    expect(needsOf(first[0]).social).toBeLessThan(LONELY_BELOW);
    const bytes = await save();
    fastForward(10 * 60 + 50);
    const jobs = jobsNow();
    await load(bytes);
    fastForward(10 * 60 + 50);
    expect(jobsNow()).toBe(jobs);
  }, 60_000);

  // The loaded town assigns jobs before its first needs update; the run it was
  // saved from assigned them after that minute's update.
  it('a town saved on the last minute of an hour, as its best builder grows lonely, keeps the builders of the run it was saved from', async () => {
    init(42);
    fastForward(10 * 60 - 1);
    const [first, second] = adults();
    first[1].skills.building = 1;
    second[1].skills.building = 0.8;
    // Half a minute's drift above the line at 09:59, so below it at 10:00.
    needsOf(first[0]).social = LONELY_BELOW + (simData.needs.decayPerDay.social / TICKS_PER_DAY) * 0.5;
    ww.settlement!.applyProject({
      decision: 'sow',
      type: 'project',
      projectId: 'sow-grain',
      buildingTypeId: 'field',
      site: { x: first[1].homeTile[0] + 8, y: first[1].homeTile[1] + 8 },
      roadTiles: [],
      budgetSpent: 0,
      reasons: [],
    });
    const bytes = await save();
    fastForward(10 * 60);
    const jobs = jobsNow();
    await load(bytes);
    fastForward(10 * 60);
    expect(jobsNow()).toBe(jobs);
  }, 60_000);
});

/**
 * A lonely villager with a job stood on 'visit friends' from 06:00 to 20:00,
 * every day: company comes only from housemates in the evening, so by day the
 * need never eased and work never won (seed 7 day 200, seed 1 day 395).
 * 25 s at 1x is 100 game minutes.
 */
describe('a villager with a job never looks the same for 25 s of a working day (seed 42, day 1)', () => {
  const MAX_STILL_TICKS = 25 * BASE_TICKS_PER_SECOND;
  const MORNING = 8 * 60;
  const EVENING = 18 * 60;

  /** Every adult in dire want of `need`, at 08:00 on `day`. */
  function townInWantOf(need: 'social' | 'safety' | 'purpose', day = 1): void {
    init(42);
    fastForward(day * TICKS_PER_DAY + MORNING);
    for (const [, v, needs] of ww.settlement!.agentView().world.query(Villager, NeedsComponent)) {
      if (!v.dead && v.ageYears >= simData.lifecycle.childMaxYears) needs[need] = 0;
    }
  }

  /** What each villager with a job shows now: action, tile, load and work bar. */
  function looks(): Map<number, string> {
    const { world, entityOf } = ww.settlement!.agentView();
    const out = new Map<number, string>();
    for (const v of renderState({ trees: false }).villagers) {
      if (v.dead || world.getComponent(entityOf(v.id)!, Villager)!.workplace === null) continue;
      out.set(v.id, `${v.action}|${v.x},${v.y}|${v.carry ?? ''}|${v.workProgress ?? ''}`);
    }
    return out;
  }

  it.each(['social', 'safety', 'purpose'] as const)(
    'however low its %s need, it goes back to work',
    (need) => {
      townInWantOf(need);
      const since = new Map<number, { look: string; tick: number }>();
      const employed = new Set<number>();
      const worked = new Set<number>();
      const stuck = new Map<number, string>();
      for (let t = MORNING; t < EVENING; t++) {
        tick();
        const now = looks();
        for (const id of since.keys()) if (!now.has(id)) since.delete(id);
        for (const [id, look] of now) {
          employed.add(id);
          if (look.startsWith('work at job')) worked.add(id);
          const last = since.get(id);
          if (last?.look !== look) since.set(id, { look, tick: t });
          else if (t - last.tick > MAX_STILL_TICKS) stuck.set(id, `${look} for ${t - last.tick} minutes`);
        }
      }
      expect(employed.size).toBeGreaterThanOrEqual(6);
      expect([...stuck]).toEqual([]);
      expect([...worked].sort()).toEqual([...employed].sort());
    },
    60_000,
  );

  it('it still takes a midday break for company, and a town saved during it carries on as the run it was saved from', async () => {
    townInWantOf('social');
    const plans = (): string => JSON.stringify([...looks().keys()].map((id) => [id, villagerAgent(id)!.plan]));
    fastForward(TICKS_PER_DAY + 13 * 60 - 1);
    const visiting = [...looks().values()].filter((look) => look.startsWith('visit friends'));
    expect(visiting.length).toBeGreaterThan(0);
    const bytes = await save();
    const later = TICKS_PER_DAY + 13 * 60 + 10;
    fastForward(later);
    const continued = plans();
    expect(continued).toContain('visit friends');
    await load(bytes);
    fastForward(later);
    expect(plans()).toBe(continued);
  }, 60_000);

  // A load renumbers the entities of a grown town, so a break timed by entity
  // id moved: on day 40 a villager visiting at 12:32 went on working instead.
  it('a town of day 40 loaded during the break sends the same villagers for company at the same minutes', async () => {
    const day = 40 * TICKS_PER_DAY;
    townInWantOf('social', 40);
    fastForward(day + 12 * 60 + 30);
    const bytes = await save();
    /** Who is seeking company, minute by minute until the break is over. */
    const visitors = (): string[] =>
      Array.from({ length: 100 }, () => {
        tick();
        return [...looks()]
          .filter(([, look]) => look.startsWith('visit friends'))
          .map(([id]) => id)
          .join();
      });
    const continued = visitors();
    expect(continued.some((ids) => ids !== '')).toBe(true);
    await load(bytes);
    expect(visitors()).toEqual(continued);
  }, 60_000);
});

/**
 * What a viewer reads in the inspector while following a worker. The Carrying
 * row used to stay '—' for two game hours and then jump to a full load, and
 * the Work row's whole percents stood still on some ticks.
 */
describe("the followed worker's readout moves with its work (seed 42, day 1)", () => {
  interface Readout {
    /** The Work row's percent. */
    percent: number;
    /** The Carrying row's text. */
    carrying: string;
  }
  const sim = { villager, villagers, villagerAgent, townEvents } as unknown as SimBindings;

  function readout(id: number): Readout {
    const html = inspectorHtml({ sim, selection: { kind: 'villager', id, x: null, y: null } });
    const row = (label: string): string => new RegExp(`<b>${label}:</b> ([^<]*)`).exec(html)![1];
    return {
      percent: Number(/(?:next load|felling a tree) ([\d.]+)%/.exec(row('Work'))?.[1] ?? NaN),
      carrying: row('Carrying'),
    };
  }

  /** Tick the town on until a villager (not a builder, whose work is its
   *  site) is in the first minutes of a load, before its first unit. */
  function workerStartingALoad(): number {
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      const starting = renderState({ trees: false }).villagers.find(
        (v) => (v.workProgress ?? 1) < 0.06 && villagerAgent(v.id)!.siteWork === null,
      );
      if (starting) return starting.id;
    }
    throw new Error('nobody started a load within a game day');
  }

  /** Follow workers until one works a whole load without leaving to eat or
   *  sleep: its readout on every tick, the last one as it sets off. */
  function watchOneLoad(): { id: number; shown: Readout[] } {
    for (let attempt = 0; attempt < 20; attempt++) {
      const id = workerStartingALoad();
      const shown = [readout(id)];
      while (villagerAgent(id)!.workProgress !== null && shown.length <= simData.workLoads.ticksPerLoad) {
        tick();
        shown.push(readout(id));
      }
      if (villagerAgent(id)!.inventory.length > 0) return { id, shown };
    }
    throw new Error('no worker finished a load in 20 tries');
  }

  // Starts its own town, so it stays after the blocks that share seed 42's run.
  it('over one load, progress rises every tick and the goods in hand grow into the load carried off', () => {
    init(42);
    const { id, shown } = watchOneLoad();
    const carriedOff = shown.pop()!;
    expect(shown.length, 'ticks watched at work').toBeGreaterThan(100);

    const stalled = shown.filter((r, i) => i > 0 && !(r.percent > shown[i - 1].percent));
    expect(stalled, 'ticks on which the percent did not rise').toEqual([]);

    const load = villagerAgent(id)!.inventory[0];
    expect(carriedOff.carrying).toBe(`${load.quantity} ${load.type} → stockpile`);
    // One unit at a time, from none to one short of the whole load.
    const amounts = [...new Set(shown.map((r) => r.carrying))];
    expect(amounts).toEqual(Array.from({ length: load.quantity }, (_, n) => `${n} of ${load.quantity} ${load.type}`));
  }, 60_000);
});
