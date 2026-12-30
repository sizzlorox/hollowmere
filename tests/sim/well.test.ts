/**
 * BRIEF "Thirst: water from a well or river" and "Villagers form bucket lines
 * from wells": thirst falls all day and is met only standing at a well or on
 * a river or lake shore, and a fire in reach of a well has a line of people
 * passing buckets to it, which puts it out sooner.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { Building } from '../../src/sim/building.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { MindComponent } from '../../src/sim/mind.js';
import { Position } from '../../src/sim/position.js';
import { Settlement } from '../../src/sim/settlement.js';
import { pickMotive, scoreMotives, sleepScore, SLEEP_PRIORITY, type Motive } from '../../src/sim/scorer.js';
import { BUCKET_ACTION, FIRE_PRIORITY, URGENT_PRIORITY } from '../../src/sim/systems/well.js';
import { NeedsComponent, Villager } from '../../src/sim/villager.js';
import { buildingActivity } from '../../src/worker/building-activity.js';
import { fastForward, init, load, save, tick, triggerDisaster } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

const T = simData.water;
/** Before the council orders seed 42's own well (day 10): the wells here are
 *  the ones a test puts up. */
const DAY = 8;
const at = (hour: number, day = DAY): number => day * TICKS_PER_DAY + hour * 60;

const town = (): Settlement => ww.settlement!;
const world = () => town().agentView().world;

/** Put up a finished `typeId`, its corner (dx, dy) from the camp fire. */
function build(typeId: string, dx: number, dy: number): { entity: number; x: number; y: number } {
  const camp = town().getCamp();
  const spot = { x: camp.x + dx, y: camp.y + dy };
  const entity = world().createEntity();
  world().addComponent(entity, Position, spot);
  world().addComponent(entity, Building, { typeId, state: 'active' });
  return { entity, ...spot };
}

interface Person {
  id: number;
  entity: number;
  name: string;
  age: number;
  thirst: number;
  goal: string | null;
  plan: string[];
  x: number;
  y: number;
}
function people(): Person[] {
  const { genealogyOf } = town().agentView();
  return town()
    .getVillagers()
    .filter((v) => !v.dead)
    .map((v) => {
      const pos = world().getComponent(v.entity, Position)!;
      const thirst = world().getComponent(v.entity, NeedsComponent)!.thirst;
      return {
        id: genealogyOf(v.entity)!,
        entity: v.entity,
        name: v.name,
        age: v.ageYears,
        thirst,
        goal: v.currentGoalId,
        plan: [...v.currentPlan],
        x: pos.x,
        y: pos.y,
      };
    });
}

const beside = (p: { x: number; y: number }, q: { x: number; y: number }): boolean =>
  Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) === 1;
const onShore = (p: { x: number; y: number }): boolean =>
  [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ].some(([dx, dy]) => ww.currentWorld!.getTile(p.x + dx, p.y + dy)?.terrain === 'water');

/** Run a whole day, noting where everyone stood each minute their thirst
 *  eased. Needs are met before anyone steps, so that is where the minute
 *  before left them. */
function watchDrinking(): Person[] {
  const drinks: Person[] = [];
  let before = new Map(people().map((p) => [p.id, p]));
  for (let minute = 0; minute < TICKS_PER_DAY; minute++) {
    tick();
    const now = people();
    for (const p of now) {
      const was = before.get(p.id);
      if (was && p.age >= T.minAgeYears && p.thirst > was.thirst) drinks.push(was);
    }
    before = new Map(now.map((p) => [p.id, p]));
  }
  return drinks;
}

describe('drinking happens at a water source', () => {
  it('a town with a well drinks at the well, everyone, every day', () => {
    init(9); // the river is 30 tiles from the camp, and nobody fells trees beside it
    fastForward(at(6));
    const well = build('well', 4, 3);
    const drinks = watchDrinking();
    for (const d of drinks) expect(beside(d, well) || onShore(d), `${d.name} drank at ${d.x},${d.y}`).toBe(true);
    const atWell = new Set(drinks.filter((d) => beside(d, well)).map((d) => d.id));
    for (const p of people())
      if (p.age >= T.minAgeYears) expect(atWell.has(p.id), `${p.name} never came to the well`).toBe(true);
  }, 60_000);

  it('a town without one walks to the river, and nobody goes dry', () => {
    init(42);
    fastForward(at(6));
    const drinks = watchDrinking();
    expect(new Set(drinks.map((d) => d.id)).size).toBeGreaterThanOrEqual(6);
    for (const d of drinks) expect(onShore(d), `${d.name} drank at ${d.x},${d.y}`).toBe(true);
    for (const p of people()) expect(p.thirst, p.name).toBeGreaterThan(simData.needs.critical.thirst);
  }, 60_000);

  it('they go to the nearer of two wells', () => {
    init(42);
    fastForward(at(6));
    const near = build('well', 4, 3);
    const far = build('well', 14, 3);
    const drinks = watchDrinking().filter((d) => !onShore(d));
    const count = (w: { x: number; y: number }): number => drinks.filter((d) => beside(d, w)).length;
    expect(count(near)).toBeGreaterThan(0);
    expect(count(near)).toBeGreaterThan(count(far));
  }, 60_000);

  it('a drink takes minutes, and then they go back to what they were doing', () => {
    init(42);
    fastForward(at(6));
    build('well', 4, 3);
    const drinks = watchDrinking();
    const minutes = new Map<number, number>();
    for (const d of drinks) minutes.set(d.id, (minutes.get(d.id) ?? 0) + 1);
    for (const [id, n] of minutes) expect(n, `villager ${id}`).toBeLessThan(60);
  }, 60_000);

  it('a parched villager gets up in the night to drink', () => {
    init(42);
    fastForward(at(23));
    const well = build('well', 4, 3);
    const [sleeper] = people().filter((p) => p.age >= T.minAgeYears && !beside(p, well));
    world().getComponent(sleeper.entity, NeedsComponent)!.thirst = T.urgentBelow - 0.05;
    let drank = false;
    for (let i = 0; i < 180 && !drank; i++) {
      tick();
      const p = people().find((q) => q.id === sleeper.id)!;
      drank = beside(p, well) && p.thirst > 0.5;
    }
    expect(drank).toBe(true);
  }, 60_000);

  it('a villager with no job stops looking for work to drink before it is parched', () => {
    init(9);
    fastForward(at(9, 19)); // the camp has wood enough: its choppers have no work
    const well = build('well', 4, 3);
    const jobless = (entity: number): boolean => world().getComponent(entity, Villager)!.workplace === null;
    const idler = people().find(
      (p) => p.age >= simData.lifecycle.childMaxYears && jobless(p.entity) && !beside(p, well) && !onShore(p),
    )!;
    const needs = world().getComponent(idler.entity, NeedsComponent)!;
    expect(needs.purpose).toBeLessThanOrEqual(simData.needs.critical.purpose);
    needs.thirst = T.drinkBelow - 0.05;
    let drank = false;
    for (let i = 0; i < 180 && !drank; i++) {
      tick();
      expect(jobless(idler.entity)).toBe(true);
      drank = needs.thirst > T.drinkBelow;
    }
    expect(drank).toBe(true);
  }, 60_000);

  it('a ruined well gives no water', () => {
    init(42);
    fastForward(at(6));
    const well = build('well', 4, 3);
    world().getComponent(well.entity, Building)!.state = 'ruin';
    const drinks = watchDrinking();
    expect(drinks.length).toBeGreaterThan(0);
    for (const d of drinks) expect(onShore(d)).toBe(true);
  }, 60_000);

  it('a town saved while someone is on the way to the well goes on as the run it was saved from', async () => {
    init(42);
    fastForward(at(6));
    build('well', 4, 3);
    let guard = TICKS_PER_DAY;
    while (!people().some((p) => p.goal === 'fetch water' && p.plan.length > 0) && guard-- > 0) tick();
    expect(guard).toBeGreaterThan(0);
    const bytes = await save();
    const until = town().getTickCount() + 600;
    const look = (): string => JSON.stringify(people().map((p) => [p.id, p.x, p.y, p.plan, p.thirst]));
    fastForward(until);
    const continued = look();
    await load(bytes);
    fastForward(until);
    expect(look()).toBe(continued);
  }, 60_000);

  it('with no map there is nowhere to walk: they drink at their hours, as before', () => {
    const s = new Settlement(1);
    for (let i = 0; i < 3 * TICKS_PER_DAY; i++) s.tick();
    expect(s.getDeathsByCause().thirst).toBe(0);
    for (const [, v, needs] of s.agentView().world.query(Villager, NeedsComponent))
      if (!v.dead) expect(needs.thirst).toBeGreaterThan(0.6);
  });
});

describe('the council digs a well early', () => {
  // Seed 15's camp is the furthest from water of the seeds probed: 74 tiles.
  it.each([42, 15])(
    'seed %i: a well stands within the first two months, close by the camp, and people drink there',
    (seed) => {
      init(seed);
      fastForward(60 * TICKS_PER_DAY);
      expect(town().getDeathsByCause().thirst).toBe(0);
      const well = town()
        .getBuildingSites()
        .find((b) => b.typeId === 'well' && b.state === 'active');
      expect(well).toBeDefined();
      const camp = town().getCamp();
      const [dx, dy] = [well!.x - camp.x, well!.y - camp.y];
      expect(dx >= -6 && dx < 6 && dy >= -6 && dy < 6, `well ${dx},${dy} from the camp`).toBe(true);
      const drinks = watchDrinking();
      expect(drinks.some((d) => beside(d, well!))).toBe(true);
    },
    120_000,
  );
});

describe('bucket lines', () => {
  const carriers = (): Person[] => people().filter((p) => p.plan.includes(BUCKET_ACTION));

  beforeEach(() => {
    init(42);
    fastForward(at(9));
  });

  it('a fire in reach of a well calls grown-ups into a line between the two, each on a tile of their own', () => {
    const well = build('well', -2, 2);
    build('woodenHouse', -5, 2);
    expect(carriers()).toEqual([]);
    triggerDisaster('fire');
    const [fire] = town().getBurningTiles();
    fastForward(town().getTickCount() + 120); // some come from as far as the river
    const line = carriers();
    expect(line.length).toBeGreaterThanOrEqual(3);
    expect(new Set(line.map((p) => `${p.x},${p.y}`)).size).toBe(line.length);
    for (const p of line) {
      expect(p.age).toBeGreaterThanOrEqual(simData.lifecycle.childMaxYears);
      const [x0, x1] = [Math.min(well.x, fire.x) - 2, Math.max(well.x, fire.x) + 2];
      const [y0, y1] = [Math.min(well.y, fire.y) - 2, Math.max(well.y, fire.y) + 2];
      expect(p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1, `${p.name} at ${p.x},${p.y}`).toBe(true);
    }
    expect(buildingActivity(town(), well.entity, { workers: 0, atWork: false }, 0)).toBe(
      `bucket line to the fire: ${line.length} people`,
    );
  });

  it('and lets them go once the fire is out', () => {
    build('well', -2, 2);
    build('woodenHouse', -5, 2);
    triggerDisaster('fire');
    fastForward(town().getTickCount() + 60);
    expect(carriers().length).toBeGreaterThan(0);
    let guard = 20 * TICKS_PER_DAY;
    while (town().getBurningTiles().length > 0 && guard-- > 0) tick();
    fastForward(town().getTickCount() + 15);
    expect(carriers()).toEqual([]);
  }, 60_000);

  it('no line without a well, or for a fire out of its reach', () => {
    build('woodenHouse', -5, 2);
    triggerDisaster('fire');
    fastForward(town().getTickCount() + 60);
    expect(carriers()).toEqual([]);
    build('well', 5, -5);
    fastForward(town().getTickCount() + 60);
    expect(carriers()).toEqual([]);
  });

  it('tired villagers asleep at night still get up for a fire', () => {
    fastForward(at(2, DAY + 1));
    build('well', -2, 2);
    build('woodenHouse', -5, 2);
    // Fed and well, but short of the sleep a villager counts as enough.
    for (const [, v, needs] of world().query(Villager, NeedsComponent)) if (!v.dead) needs.rest = 0.5;
    triggerDisaster('fire');
    for (const [, mind] of world().query(MindComponent)) mind.interrupted = true;
    tick();
    expect(carriers().length).toBeGreaterThanOrEqual(3);
  });

  it.each([
    ['by night', 2, DAY + 1],
    ['by day', 10, DAY],
  ])(
    '%s, a grown-up born in town, who has no needs or place on the map, does not take a place in the line',
    (_when, hour, day) => {
      fastForward(at(hour, day));
      build('well', -2, 2);
      build('woodenHouse', -5, 2);
      // Born here, they come before the founders in the line's order.
      for (let i = 0; i < T.bucketLineSize; i++) {
        const born = world().createEntity();
        const [, parent] = world().query(Villager)[0];
        world().addComponent(born, Villager, { ...parent, name: `born-${i}`, ageYears: 20, spouse: null });
        world().addComponent(born, MindComponent, 60);
      }
      triggerDisaster('fire');
      for (const [, mind] of world().query(MindComponent)) mind.interrupted = true;
      fastForward(town().getTickCount() + 120);
      const passing = world()
        .query(MindComponent)
        .filter(([, mind]) => mind.currentPlan.some((step) => step.actionId === BUCKET_ACTION));
      expect(passing.length).toBeGreaterThanOrEqual(3);
    },
  );

  it.each([
    ['tired', 0.5],
    ['rested', 0.9],
  ])('a %s villager chilled through at night goes to bed by its fire, not into the line', (_name, rest) => {
    fastForward(at(2, DAY + 1));
    build('well', -2, 2);
    build('woodenHouse', -5, 2);
    for (const [, v, needs] of world().query(Villager, NeedsComponent)) {
      if (v.dead) continue;
      needs.rest = rest;
      needs.warmth = 0.1;
    }
    triggerDisaster('fire');
    for (const [, mind] of world().query(MindComponent)) mind.interrupted = true;
    tick();
    const goals = [...world().query(Villager, MindComponent)]
      .filter(([, v]) => !v.dead)
      .map(([, , mind]) => mind.currentGoalId);
    expect(goals).toEqual(goals.map(() => 'sleep'));
  });

  it.each([
    ['by day', 12],
    ['at night', 2],
  ])('a villager freezing and parched in a cold snap goes for water first, %s', (_name, hour) => {
    fastForward(at(hour, DAY + 1));
    triggerDisaster('cold');
    for (const [, v, needs] of world().query(Villager, NeedsComponent)) {
      if (v.dead) continue;
      needs.warmth = 0.05;
      needs.thirst = 0.1;
    }
    for (const [, mind] of world().query(MindComponent)) mind.interrupted = true;
    tick();
    const goals = people()
      .filter((p) => p.age >= T.minAgeYears)
      .map((p) => p.goal);
    expect(goals).toEqual(goals.map(() => 'fetch water'));
  });

  it('nobody hops between bed and the line all night (seed 0, midwinter)', () => {
    init(0);
    fastForward(at(0, 270) + 30);
    triggerDisaster('fire');
    const goals = new Map<number, string | null>();
    const trips = new Map<string, number>();
    for (let minute = 0; minute < 6 * TICKS_PER_DAY; minute++) {
      tick();
      for (const [entity, , mind] of world().query(Villager, MindComponent)) {
        const [was, is] = [goals.get(entity), mind.currentGoalId];
        goals.set(entity, is);
        if (was !== 'sleep' || is !== 'fight fire') continue;
        const day = `villager ${entity} day ${Math.floor((town().clock.ticks - TICKS_PER_DAY / 2) / TICKS_PER_DAY)}`;
        trips.set(day, (trips.get(day) ?? 0) + 1);
      }
    }
    expect(trips.size).toBeGreaterThan(0);
    expect([...trips].filter(([, n]) => n > 3)).toEqual([]);
  }, 120_000);

  it('a fire that burns for days does not wear the line into the ground: the worn out sleep', () => {
    init(42);
    fastForward(at(0, 90));
    triggerDisaster('fire');
    let [rest, health] = [1, 1];
    for (let minute = 0; minute < 5 * TICKS_PER_DAY; minute++) {
      tick();
      for (const [, v, needs] of world().query(Villager, NeedsComponent)) {
        if (v.dead) continue;
        rest = Math.min(rest, needs.rest);
        health = Math.min(health, needs.health);
      }
    }
    expect(rest).toBeGreaterThan(0);
    expect(health).toBeGreaterThan(0.8);
  }, 120_000);

  it('the fire outweighs sleep long overdue, and never sleep gone critical', () => {
    const critical = simData.needs.critical.rest;
    const fire: Motive = {
      id: 'fight fire',
      type: 'personal',
      basePriority: FIRE_PRIORITY,
      facts: {},
      isSatisfied: () => false,
    };
    const sleep: Motive = {
      id: 'sleep',
      type: 'personal',
      need: 'rest',
      basePriority: SLEEP_PRIORITY,
      facts: {},
      isSatisfied: () => false,
    };
    const wants = (rest: number): string | undefined =>
      pickMotive(
        {
          needs: { rest },
          traits: { diligence: 1, sociability: 1, bravery: 1, frugality: 1 },
          timeOfDay: 0,
          dayOfYear: 0,
          season: 0,
          temperature: 10,
          weather: 'clear',
          jobDuty: null,
          familyObligations: [],
          knownFacts: {},
        },
        [fire, sleep],
      )?.id;
    expect(wants(critical + 0.001)).toBe('fight fire');
    expect(wants(critical)).toBe('sleep');
  });

  it('on a stormy night too, when bed weighs more, the fire comes between sleep long overdue and sleep gone critical', () => {
    const critical = simData.needs.critical.rest;
    const overdue = sleepScore('rest', critical + 0.001, undefined, 'storm');
    expect(overdue).toBeGreaterThan(sleepScore('rest', critical + 0.001));
    expect(FIRE_PRIORITY).toBeGreaterThan(overdue);
    expect(FIRE_PRIORITY).toBeLessThan(sleepScore('rest', critical, undefined, 'storm'));
  });

  it('water that cannot wait outweighs bed by the fire on the coldest, stormiest night', () => {
    const drink: Motive = {
      id: 'fetch water',
      type: 'survival',
      basePriority: URGENT_PRIORITY,
      facts: {},
      isSatisfied: () => false,
    };
    const bed: Motive = {
      id: 'sleep',
      type: 'personal',
      need: 'warmth',
      basePriority: SLEEP_PRIORITY,
      facts: {},
      isSatisfied: () => false,
    };
    const coldest = Math.min(...simData.climate.seasonTemperatureMin, simData.disasters.cold.snapTemperatureC);
    const [first, second] = scoreMotives(
      {
        needs: { warmth: 0 },
        traits: { diligence: 1, sociability: 1, bravery: 1, frugality: 1 },
        timeOfDay: 0,
        dayOfYear: 0,
        season: 3,
        temperature: coldest,
        weather: 'storm',
        jobDuty: null,
        familyObligations: [],
        knownFacts: {},
      },
      [bed, drink],
    );
    expect(first.motive.id).toBe('fetch water');
    expect(second.score).toBe(sleepScore('warmth', 0, coldest, 'storm'));
  });

  it('a starving villager sees to itself first', () => {
    build('well', -2, 2);
    build('woodenHouse', -5, 2);
    for (const [, v, needs] of world().query(Villager, NeedsComponent)) if (!v.dead) needs.hunger = 0.1;
    triggerDisaster('fire');
    for (const [, mind] of world().query(MindComponent)) mind.interrupted = true;
    tick();
    expect(carriers()).toEqual([]);
  });

  it('a fire near a well is out after a day more often than one without', () => {
    const outAfterADay = (well: boolean, starving = false): number => {
      let out = 0;
      for (let seed = 1; seed <= 60; seed++) {
        const s = new Settlement(seed);
        const put = (typeId: string, x: number, y: number): void => {
          const e = s.agentView().world.createEntity();
          s.agentView().world.addComponent(e, Position, { x, y });
          s.agentView().world.addComponent(e, Building, { typeId, state: 'active' });
        };
        // No map: the camp is (0,0).
        put('woodenHouse', -5, -5);
        if (well) put('well', -3, -4);
        s.strikeDisaster('fire', { x: -5, y: -5 });
        for (let i = 0; i < TICKS_PER_DAY; i++) {
          if (starving) for (const [, needs] of s.agentView().world.query(NeedsComponent)) needs.hunger = 0.1;
          s.tick();
        }
        if (!s.getBurningTiles().some((t) => t.x === -5 && t.y === -5)) out++;
      }
      return out;
    };
    const [dry, wet] = [outAfterADay(false), outAfterADay(true)];
    expect(dry).toBe(0);
    expect(wet).toBeGreaterThan(18); // half of 60, less chance
    // The well alone does nothing: with everyone too hungry to come, it burns on.
    expect(outAfterADay(true, true)).toBe(0);
  }, 120_000);
});
