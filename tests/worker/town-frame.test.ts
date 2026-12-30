/**
 * The town as the renderer is sent it: every living person of the genealogy is
 * on the map, those born in the town too. The HUD counted six children while no
 * child stood anywhere, and a birth in the chronicle led nowhere.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { Building } from '../../src/sim/building.js';
import { dayHours } from '../../src/sim/climate.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { ConstructionSystem } from '../../src/sim/construction.js';
import { World } from '../../src/sim/ecs.js';
import { LifeStageComponent } from '../../src/sim/lifecycle.js';
import { Position } from '../../src/sim/position.js';
import { putOnRounds } from '../../src/sim/rounds.js';
import { Villager } from '../../src/sim/villager.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { entityGameId, isDrawn } from '../../src/renderer/game-id.js';
import { villagerAgent } from '../../src/worker/agent-detail.js';
import { fastForward, init, load, save, tick } from '../../src/worker/index.js';
import { renderState, villagerPosition, type RenderVillager } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';

const { childMaxYears } = simData.lifecycle;
const { schoolStartAgeYears } = simData.civic;
const { schoolFromHour, schoolToHour } = simData.childhood;

const town = () => ww.settlement!;
const livingChildren = () =>
  town()
    .getGenealogyRecords()
    .filter((r) => !r.dead && r.mother !== null)
    .map((r) => r.id);
const people = (): Map<number, RenderVillager> =>
  new Map(renderState({ trees: false }).villagers.map((v) => [v.id, v] as const));
const tileOf = ({ x, y }: { x: number; y: number }): string => `${x},${y}`;
const villagerOf = (id: number): Villager => town().world.getComponent(town().agentView().entityOf(id)!, Villager)!;
const timeOfDay = (): number => town().clock.timeOfDay;
const playUntilMinute = (minute: number): void => {
  do tick();
  while (timeOfDay() !== minute);
};

describe('the children of seed 42 in its second year', () => {
  /** Child -> what it was seen as, minute by minute, over day 495. */
  const seen = new Map<number, RenderVillager[]>();
  let children: number[] = [];

  beforeAll(() => {
    init(42);
    fastForward(495 * TICKS_PER_DAY);
    children = livingChildren();
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      const now = people();
      for (const id of children) if (now.has(id)) seen.set(id, [...(seen.get(id) ?? []), now.get(id)!]);
    }
  }, 240_000);

  it('are all on the map, and each is about in more than one place in a day', () => {
    expect(children.length).toBeGreaterThanOrEqual(5);
    for (const id of children) {
      expect(seen.get(id), `child ${id}`).toHaveLength(TICKS_PER_DAY);
      expect(new Set(seen.get(id)!.map(tileOf)).size, `tiles of child ${id}`).toBeGreaterThan(3);
      expect(villagerPosition(id)).toEqual({ x: expect.any(Number), y: expect.any(Number) });
    }
  });

  it('walk: one tile a minute at most, on ground one can walk on', () => {
    expect(seen.size).toBe(children.length);
    for (const [id, track] of seen) {
      track.forEach((v, i) => {
        const last = track[i - 1] ?? v;
        const steps = Math.max(Math.abs(v.x - last.x), Math.abs(v.y - last.y));
        expect(steps, `child ${id} at minute ${i}`).toBeLessThanOrEqual(1);
        expect(town().moveGrid!.cost(v.x, v.y).walkable).toBe(true);
      });
    }
  });

  it('are drawn as children by day and are indoors at night', () => {
    const { bedtime, dawn } = dayHours(town().clock.dayOfYear);
    const drawnAt = (minute: number): boolean[] =>
      children.map((id) => {
        const v = seen.get(id)![minute - 1];
        const [e] = buildEntities({ ...renderState({ trees: false }), villagers: [v] }, 'Summer');
        expect(entityGameId(e, 'walk')).toBe('animation/villager_child/walk');
        return isDrawn(e);
      });
    expect(drawnAt(12 * 60)).toEqual(children.map(() => true));
    expect(drawnAt(Math.min(bedtime + 90, TICKS_PER_DAY))).toEqual(children.map(() => false));
    expect(drawnAt(dawn - 60)).toEqual(children.map(() => false));
  });

  it('take no job and carry nothing', () => {
    const jobs = children.filter((id) => town().jobs.has(town().agentView().entityOf(id)!));
    expect(jobs).toEqual([]);
    for (const track of seen.values()) expect(track.some((v) => v.carrying || v.work !== undefined)).toBe(false);
  });

  it('tell the inspector what they are about', () => {
    playUntilMinute(12 * 60);
    for (const id of children) {
      const { currentGoal, plan, x, y } = villagerAgent(id)!;
      expect(currentGoal).toMatch(/play near home|keep (mother|father) company|rest at home/);
      expect(plan).toContain(currentGoal);
      expect({ x, y }).toEqual(villagerPosition(id));
    }
  });

  it('are about nothing once dead, as the settlers are', () => {
    const settler = town()
      .getGenealogyRecords()
      .find((r) => !r.dead && r.mother === null)!.id;
    for (const id of [children[0], settler]) {
      villagerOf(id).dead = true;
      expect(villagerAgent(id), `villager ${id}`).toMatchObject({ currentGoal: null, plan: [] });
      villagerOf(id).dead = false;
    }
  });

  it('go on from a save as in the run it was made from', async () => {
    playUntilMinute(13 * 60 + 10);
    const file = await save();
    const watch = (): string[] => {
      const out: string[] = [];
      for (let t = 0; t < 300; t++) {
        tick();
        const now = people();
        out.push(children.map((id) => tileOf(now.get(id)!)).join(' '));
      }
      return out;
    };
    const before = children.map((id) => villagerPosition(id));
    const played = watch();
    await load(file);
    expect(children.map((id) => villagerPosition(id))).toEqual(before);
    expect(watch()).toEqual(played);
  });

  it('are put on the map at home by a save from before they had a place there', async () => {
    const state = town().saveState();
    const gone = new Set(state.live.villagers.filter((_, id) => children.includes(id)));
    const { components } = state.live.world;
    components.position = components.position!.filter(([entity]) => !gone.has(entity));
    delete components.rounds;
    town().setState(state);
    for (const id of children)
      expect(villagerPosition(id)).toEqual({
        x: villagerOf(id).homeTile[0],
        y: villagerOf(id).homeTile[1],
      });
  });
});

describe('a child is on the map from the minute it is born', () => {
  it('at its mother’s home', () => {
    init(42);
    fastForward(360 * TICKS_PER_DAY);
    expect(livingChildren()).toEqual([]);
    for (let t = 0; livingChildren().length === 0 && t < 90 * TICKS_PER_DAY; t++) tick();
    const [born] = livingChildren();
    expect(born, 'nobody was born').toBeDefined();
    const [x, y] = villagerOf(born).homeTile;
    const at = villagerPosition(born)!;
    expect(Math.max(Math.abs(at.x - x), Math.abs(at.y - y))).toBeLessThanOrEqual(1);
  }, 240_000);
});

describe('as they grow', () => {
  let child = -1;

  beforeAll(() => {
    init(42);
    fastForward(495 * TICKS_PER_DAY);
    child = livingChildren()[0];
  }, 240_000);

  const setAge = (years: number): void => {
    const record = town().genealogy.getVillagers()[child];
    record.ageDays = years * 360;
    villagerOf(child).ageYears = years;
    town().world.getComponent(town().agentView().entityOf(child)!, LifeStageComponent)!.ageDays = years * 360;
  };
  /** Everything it is about over the next day, and where it was for it. */
  const aDay = (): Map<string, Set<string>> => {
    const out = new Map<string, Set<string>>();
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      const { currentGoal, planStep, x, y } = villagerAgent(child)!;
      if (planStep !== 1) continue;
      out.set(currentGoal!, (out.get(currentGoal!) ?? new Set()).add(`${x},${y}`));
    }
    return out;
  };

  const chores = /help in the field|fetch water|feed the animals/;
  const school = () =>
    town()
      .getBuildingSites()
      .find((s) => s.typeId === 'school' && s.state === 'active')!;

  it('under school age it goes to neither school nor chores', () => {
    const day = [...aDay().keys()].join();
    expect(day).toContain('play near home');
    expect(day).not.toMatch(chores);
    expect(day).not.toContain('go to school');
  });

  it('of school age it is beside the school in the morning, and does light chores after', () => {
    setAge(schoolStartAgeYears + 1);
    playUntilMinute((schoolToHour - 1) * 60);
    expect(villagerAgent(child)!.currentGoal).toBe('go to school');
    const { x, y } = villagerPosition(child)!;
    const beside = school().footprint.map((f) =>
      Math.max(Math.abs(school().x + f.dx - x), Math.abs(school().y + f.dy - y)),
    );
    expect(Math.min(...beside)).toBe(1);
    const hours = new Set<number>();
    const about = new Set<string>();
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      tick();
      const { currentGoal } = villagerAgent(child)!;
      about.add(currentGoal!);
      if (currentGoal === 'go to school') hours.add(Math.floor(timeOfDay() / 60));
    }
    expect([...about].join()).toMatch(chores);
    expect(Math.min(...hours)).toBe(schoolFromHour);
    expect(Math.max(...hours)).toBeLessThanOrEqual(schoolToHour);
  });

  it('helps with chores in the morning too where the school is a ruin', () => {
    setAge(schoolStartAgeYears + 1);
    const ruined = town().world.getComponent(school().entity, Building)!;
    ruined.state = 'ruin';
    playUntilMinute(0); // yesterday's lesson is over
    const day = [...aDay().keys()].join();
    ruined.state = 'active';
    expect(day).toMatch(chores);
    expect(day).not.toContain('go to school');
  });

  it('stays on the map once grown, drawn as an adult, at its job', () => {
    setAge(childMaxYears + 1);
    playUntilMinute(11 * 60);
    const now = people().get(child)!;
    const [e] = buildEntities({ ...renderState({ trees: false }), villagers: [now] }, 'Summer');
    expect(entityGameId(e, 'idle')).not.toContain('villager_child');
    const job = town().jobs.get(town().agentView().entityOf(child)!)!;
    expect([now.x, now.y]).toEqual([...job.tile]);
  });
});

describe('a child at play on a building site', () => {
  /** How far the site is cleared after an hour with one villager standing on it. */
  const cleared = (isTownBorn: boolean): number => {
    const world = new World();
    const site = world.createEntity();
    world.addComponent(site, Building, { typeId: 'woodenHouse', state: 'planned' });
    world.addComponent(site, Position, { x: 3, y: 3 });
    const entity = world.createEntity();
    const v = world.addComponent(entity, Villager, {
      name: 'v',
      sex: 'female',
      ageYears: 8,
      mother: null,
      father: null,
      spouse: null,
      children: [],
      traits: { diligence: 0.5, sociability: 0.5, bravery: 0.5, frugality: 0.5 },
      skills: { farming: 0, woodcutting: 0, building: 1, hunting: 0, crafting: 0, healing: 0, teaching: 0 },
      weightLimitKg: 15,
      home: null,
      workplace: null,
      homeTile: [3, 3],
    });
    if (isTownBorn) putOnRounds(world, entity, v);
    else world.addComponent(entity, Position, { x: 3, y: 3 });
    const construction = new ConstructionSystem();
    for (let t = 0; t < 60; t++) construction.tick(world, { season: 0, temperature: 12, precipitation: 0 });
    return world.getComponent(site, Building)!.state === 'planned' ? 0 : 1;
  };

  it('builds nothing, where a settler would', () => {
    expect(cleared(false)).toBe(1);
    expect(cleared(true)).toBe(0);
  });
});
