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
import simData from '../../data/sim.json';
import { init, tick, fastForward, save, load } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState, type SimRenderState } from '../../src/worker/render-state.js';
import { villagerAgent } from '../../src/worker/agent-detail.js';
import { villager, villagers, townEvents } from '../../src/worker/index.js';
import { inspectorHtml } from '../../src/ui/inspector.js';
import type { SimBindings } from '../../src/ui/types.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Villager } from '../../src/sim/villager.js';
import { Building, type BuildingState } from '../../src/sim/building.js';
import { Position } from '../../src/sim/position.js';
import { SkillPracticeComponent } from '../../src/sim/skills-social.js';
import { actionAnimation } from '../../src/renderer/game-id.js';
import { assignJobs, jobSkillOf } from '../../src/sim/jobs.js';
import { buildingFrozen } from '../../src/sim/construction.js';
import { World } from '../../src/sim/ecs.js';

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
      expect(rv.work).toBe(skill);
      const practice = world.getComponent(id, SkillPracticeComponent)!;
      expect(now - practice.practicedAt[skill!]).toBeLessThanOrEqual(60);
      expect(v.skills[skill!]).toBeGreaterThan(0);
    }
  });

  it('the inspector names a workplace for working villagers', () => {
    const world = ww.settlement!.agentView().world;
    const named = frame.villagers.filter((rv) => !rv.dead && world.getComponent(entityOf(rv), Villager)!.workplace !== null);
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
/** Day 120 raises a house; day 300 is winter with two sites ordered; day 495
 *  is the watched day of check-watch and app-day495-work. */
const DAYS = [120, 300, 495];
const watched = new Map<number, Watched>();
/** Winter midnights on which frost set in or lifted: the town saved minutes
 *  later, and the jobs it went on to work. */
const frostTurns: { day: number; bytes: Uint8Array; until: number; jobs: string }[] = [];

let run: Promise<void> | null = null;

/** Seed 42 up to day 495, 10:00, watching days 120 and 300 on the way (one
 *  run for the whole file: getting there is what costs). */
function runToDay495(): Promise<void> {
  return (run ??= (async () => {
    init(42);
    watched.set(120, watch(120));
    await saveNextFrostTurn(265); // autumn's end: frost sets in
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
  return JSON.stringify(living.map(([e, v]) => [genealogyOf(e), v.workplace === null ? '-' : (siteOf.get(v.workplace) ?? 'camp')]));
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
  const sites = (): [number, Building][] => [...world.query(Building)].filter(([, b]) => b.wantsBuilder()).map(([e, b]) => [e, b]);
  const stateOf = (b: Building): string => `${b.state}:${b.progress}:${b.condition}`;
  const start = sites().map(([, b]) => b);
  const w: Watched = {
    looks: new Map(), workTicks: new Map(), buildTicks: 0, stalledBuildTicks: 0, wrongBars: [], phantomLoads: [], finished: [],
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
        w.wrongBars.push(`${v.name}: bar ${v.workProgress}, inspector ${agent.siteWork} ${agent.workProgress}; ${site.state} ${site.typeId} ${site.progress}`);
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

  it('the windows are worth watching: a builder at work on day 120, sites waiting on day 300, 8+ workers on day 495', () => {
    expect(watched.get(120)!.buildTicks).toBeGreaterThan(60);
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

  it('the building queue advances: the house under way on day 120 is finished in the window', () => {
    expect(watched.get(120)!.finished).toContain('woodenHouse');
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
      name: 'Test', sex: 'male', ageYears: 30, mother: null, father: null, spouse: null, children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 0, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 40, home: null, homeTile: [12, 10], workplace: null,
    });
    return { world, site, settler };
  }

  it.each(['planned', 'materials delivered'] as const)('a %s site takes a builder in open weather and none in frost', (state) => {
    const { world, site, settler } = siteAndSettler(state);
    expect(assignJobs(world, open).get(settler)?.workplace).toBe(site);
    expect(assignJobs(world, open, undefined, undefined, true).has(settler)).toBe(false);
  });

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
    return { percent: Number(/next load ([\d.]+)%/.exec(row('Work'))?.[1] ?? NaN), carrying: row('Carrying') };
  }

  /** Tick the town on until a villager (not a builder, whose work is its
   *  site) is in the first minutes of a load. */
  function workerStartingALoad(): number {
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      const starting = renderState({ trees: false }).villagers.find((v) => (v.workProgress ?? 1) < 0.02 && villagerAgent(v.id)!.siteWork === null);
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
