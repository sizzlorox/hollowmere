/**
 * BRIEF "Comforts and their pull": a tavern that lifts mood and draws people
 * across town at set times. In the evening off-duty grown-ups walk to the
 * tavern while there is ale, stand together outside its front, drink, are
 * happier for it, and walk home to bed at closing time.
 */
import { beforeAll, describe, it, expect } from 'vitest';
import simData from '../../data/tuning.js';
import { Building, buildingType } from '../../src/sim/building.js';
import { Position } from '../../src/sim/position.js';
import { NeedsComponent, Villager } from '../../src/sim/villager.js';
import { MoodComponent } from '../../src/sim/skills-social.js';
import { dayHours } from '../../src/sim/climate.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { makeNeedsInput } from '../../src/sim/systems/needs.js';
import { TAVERN_ACTION, tavernSeats } from '../../src/sim/tavern.js';
import { init, fastForward, tick, save, load, renderState } from '../../src/worker/index.js';
import { buildingActivity } from '../../src/worker/building-activity.js';
import { ww } from '../../src/worker/state.js';

const T = simData.tavern;
const OPEN = T.openHour * 60;
const CLOSE = T.closeHour * 60;
const DAY = 40;
const at = (minute: number, day = DAY): number => day * TICKS_PER_DAY + minute;

/** Seed 42 on the afternoon of day 40, with a tavern put up near the camp and
 *  `ale` in the store. */
function townWithTavern(ale: number, options: { tavern?: boolean } = {}): void {
  init(42);
  fastForward(at(OPEN - 60));
  const s = ww.settlement!;
  const { world } = s.agentView();
  if (options.tavern !== false) {
    const camp = s.getCamp();
    const taken = new Set(
      [...world.query(Building, Position)].flatMap(([, b, p]) => b.footprint.map((f) => `${p.x + f.dx},${p.y + f.dy}`)),
    );
    const free = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 3; dy++)
        for (let dx = -1; dx <= 3; dx++) {
          if (taken.has(`${x + dx},${y + dy}`) || ww.currentWorld!.getTile(x + dx, y + dy)?.terrain === 'water')
            return false;
        }
      return true;
    };
    let site: [number, number] | null = null;
    for (let r = 4; r < 25 && !site; r++)
      for (let d = -r; d <= r && !site; d++) if (free(camp.x + r, camp.y + d)) site = [camp.x + r, camp.y + d];
    const e = world.createEntity();
    world.addComponent(e, Position, { x: site![0], y: site![1] });
    world.addComponent(e, Building, { typeId: 'tavern', state: 'active' });
  }
  if (ale > 0) s['economy'].putBack('ale', ale);
}
const people = () => {
  const s = ww.settlement!;
  const { world, genealogyOf } = s.agentView();
  return s
    .getVillagers()
    .filter((v) => !v.dead)
    .map((v) => ({
      ...v,
      id: genealogyOf(v.entity)!,
      pos: world.getComponent(v.entity, Position)!,
      home: world.getComponent(v.entity, Villager)!.homeTile,
      drinks: (world.getComponent(v.entity, MoodComponent)?.events ?? []).filter((e) => e.kind === 'tavern').length,
    }));
};
/** Living villagers within two tiles of the tavern. */
function gathered() {
  const { world } = ww.settlement!.agentView();
  const found = [...world.query(Building, Position)].find(([, b]) => b.typeId === 'tavern');
  if (!found) return [];
  const [, , p] = found;
  return people().filter((v) => v.pos.x >= p.x - 2 && v.pos.x <= p.x + 3 && v.pos.y >= p.y - 2 && v.pos.y <= p.y + 3);
}
const ale = (): number => ww.settlement!['economy'].getStock('ale');

describe('an evening at the tavern (seed 42, day 40)', () => {
  let before: number;
  let guests: ReturnType<typeof gathered>;
  let stock: number;
  let afterClose: ReturnType<typeof people>;

  beforeAll(() => {
    townWithTavern(100);
    before = gathered().filter((v) => v.currentPlan.includes(TAVERN_ACTION)).length;
    stock = ale();
    fastForward(at(OPEN + 45));
    guests = gathered().filter((v) => v.currentPlan.includes(TAVERN_ACTION));
    fastForward(at(Math.max(CLOSE, dayHours(DAY).bedtime) + 90));
    afterClose = people();
  }, 60_000);

  it('nobody is there before it opens; in the evening several adults stand there, each on a tile of their own', () => {
    expect(before).toBe(0);
    expect(guests.length).toBeGreaterThanOrEqual(3);
    expect(new Set(guests.map((v) => `${v.pos.x},${v.pos.y}`)).size).toBe(guests.length);
    for (const v of guests) expect(v.ageYears).toBeGreaterThanOrEqual(T.minAgeYears);
  });

  it('each guest drinks once, out of the town store', () => {
    for (const v of guests) expect(v.drinks, v.name).toBe(1);
    const drunk = afterClose.reduce((n, v) => n + v.drinks, 0);
    // Ale also turns a little at midnight, not within this evening.
    expect(stock - ale()).toBeCloseTo(drunk * T.alePerVisit, 6);
  });

  it('at closing time they go home to bed', () => {
    for (const g of guests) {
      const v = afterClose.find((p) => p.id === g.id)!;
      expect(v.currentGoalId, v.name).toBe('sleep');
      expect([v.pos.x, v.pos.y], v.name).toEqual([...v.home]);
    }
  });
});

describe('what the inspector says the tavern is doing', () => {
  const doing = (): string => {
    const s = ww.settlement!;
    const [entity] = [...s.agentView().world.query(Building)].find(([, b]) => b.typeId === 'tavern')!;
    return buildingActivity(s, entity, { workers: 0, atWork: false }, 0);
  };

  it('its opening hour by day, its guests in the evening', () => {
    townWithTavern(100);
    expect(doing()).toBe(`opens at ${T.openHour}:00`);
    fastForward(at(OPEN + 45));
    const guests = gathered().filter((v) => v.drinks > 0).length;
    expect(guests).toBeGreaterThanOrEqual(3);
    expect(doing()).toBe(`pouring ale for ${guests} guests`);
  }, 60_000);

  it('and the renderer is told only while guests are there, so its windows light', () => {
    const serving = (): string[] =>
      renderState({ trees: false })
        .buildings.filter((b) => b.serving)
        .map((b) => b.typeId);
    townWithTavern(100);
    expect(serving()).toEqual([]);
    fastForward(at(OPEN + 45));
    expect(serving()).toEqual(['tavern']);
    fastForward(at(CLOSE + 1));
    expect(serving()).toEqual([]);
  }, 60_000);

  it('that it is out of ale when the store is dry', () => {
    townWithTavern(0);
    expect(doing()).toBe('out of ale');
  }, 60_000);
});

describe('what the evening does', () => {
  it('lifts the mood of those who went, against the same town with no ale', () => {
    const moods = (barrels: number): Map<number, { mood: number; drinks: number }> => {
      townWithTavern(barrels);
      fastForward(at(CLOSE - 10));
      return new Map(people().map((v) => [v.id, { mood: v.mood, drinks: v.drinks }]));
    };
    const dry = moods(0);
    const wet = moods(100);
    const drinkers = [...wet].filter(([, v]) => v.drinks > 0);
    expect(drinkers.length).toBeGreaterThanOrEqual(3);
    for (const [id, v] of drinkers) expect(v.mood).toBeGreaterThan(dry.get(id)!.mood + 0.05);
  }, 120_000);

  it('a dry tavern, or a town without one, draws nobody', () => {
    for (const setup of [() => townWithTavern(0), () => townWithTavern(100, { tavern: false })]) {
      setup();
      for (let t = OPEN - 60; t < CLOSE; t++) {
        tick();
        expect(people().filter((v) => v.currentPlan.includes(TAVERN_ACTION))).toEqual([]);
      }
    }
  }, 120_000);

  it('a hungry villager sees to its hunger first', () => {
    townWithTavern(100);
    const { world } = ww.settlement!.agentView();
    fastForward(at(OPEN - 2));
    for (const [, v, needs] of world.query(Villager, NeedsComponent)) if (!v.dead) needs.hunger = 0.3;
    fastForward(at(OPEN + 5));
    for (const v of people()) expect(v.currentPlan).not.toContain(TAVERN_ACTION);
  }, 60_000);

  it('its fire keeps the guests warm on a winter evening', () => {
    init(42);
    townWithTavern(100);
    const s = ww.settlement!;
    fastForward(at(OPEN + 45));
    s['hearthsBurn'] = true; // a winter's cold, on this evening
    const { world } = s.agentView();
    const input = (entity: number) => ({
      ...makeNeedsInput(
        s,
        entity,
        world.getComponent(entity, Villager)!,
        world.getComponent(entity, NeedsComponent)!,
        null,
        s.households.homes(),
      ),
    });
    const [guest] = gathered().filter(
      (v) => v.currentPlan.includes(TAVERN_ACTION) && (v.pos.x !== v.home[0] || v.pos.y !== v.home[1]),
    );
    expect(input(guest.entity)).toMatchObject({ sheltered: true });
    world.getComponent(guest.entity, Position)!.x += 9; // out in the open
    expect(input(guest.entity)).toMatchObject({ sheltered: false, homeFirewood: false });
  }, 60_000);

  it('a town saved in the middle of the evening goes on as the run it was saved from', async () => {
    townWithTavern(100);
    fastForward(at(OPEN + 20));
    const bytes = await save();
    const look = (): string =>
      JSON.stringify([people().map((v) => [v.id, v.pos.x, v.pos.y, v.currentPlan, v.drinks, v.mood]), ale()]);
    fastForward(at(CLOSE + 30));
    const continued = look();
    await load(bytes);
    fastForward(at(CLOSE + 30));
    expect(look()).toBe(continued);
  }, 120_000);
});

describe('tavernSeats', () => {
  const footprint = buildingType('tavern').footprint;
  it('gives free walkable tiles by the building, the front (seen from the south-east) first', () => {
    const blocked = new Set(['12,10']);
    const seats = tavernSeats([10, 10], footprint, (x, y) => !blocked.has(`${x},${y}`));
    expect(new Set(seats.map(String)).size).toBe(seats.length);
    expect(seats.map(String)).not.toContain('12,10');
    for (const [x, y] of seats) {
      expect(footprint.some((f) => x === 10 + f.dx && y === 10 + f.dy)).toBe(false);
      expect(x >= 8 && x <= 13 && y >= 8 && y <= 13).toBe(true);
    }
    // The first few stand in front, where the building does not hide them.
    for (const [x, y] of seats.slice(0, 6)) expect(x > 11 || y > 11).toBe(true);
  });
});
