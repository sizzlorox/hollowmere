/**
 * Every button of the debug disaster menu does to the running town what the
 * natural disaster does (src/sim/disasters.ts), and its chronicle row has a
 * place to jump to.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  climateSnapshot,
  disasterEvents,
  init,
  renderState,
  save,
  load,
  tick,
  townEvents,
  triggerDisaster,
  villagers,
} from '../../src/worker/index.js';
import { attachWorkerBridge } from '../../src/worker/router.js';
import { ww } from '../../src/worker/state.js';
import { Building } from '../../src/sim/building.js';
import { HomeStock } from '../../src/sim/home-stock.js';
import { Stockpile } from '../../src/sim/storage.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { DEBUG_DISASTERS } from '../../src/ui/debug-menu.js';
import { buildChronicleEntries, jumpTarget } from '../../src/ui/chronicle.js';
import type { SimBindings } from '../../src/ui/types.js';
import simData from '../../data/tuning.js';

const settlement = () => ww.settlement!;
const disasters = () => {
  const state = settlement().getState().disasters;
  return { ...state, standingCrop: state.standingCrop! };
};
const herd = () =>
  settlement()
    .getState()
    .economy.pastures.reduce((n, p) => n + [...new Map(p.animals).values()].reduce((a, b) => a + b, 0), 0);

/** A finished building of `typeId`, its corner (dx, dy) from the camp tile. */
function build(typeId: string, dx: number, dy: number): { entity: number; b: Building; x: number; y: number } {
  const camp = settlement().getCamp();
  const site = { x: camp.x + dx, y: camp.y + dy };
  const ok = settlement().applyProject({
    decision: `build ${typeId}`,
    type: 'project',
    projectId: `build-${typeId}`,
    buildingTypeId: typeId,
    site,
    budgetSpent: 0,
    reasons: ['test'],
  });
  expect(ok).toBe(true);
  const { entity } = settlement()
    .getBuildingSites()
    .find((s) => s.x === site.x && s.y === site.y)!;
  const b = settlement().agentView().world.getComponent(entity, Building)!;
  b.state = 'active';
  return { entity, b, ...site };
}

const runDays = (days: number): void => {
  for (let i = 0; i < days * TICKS_PER_DAY; i++) tick();
};

/** The chronicle as the observer panel lists it, disasters only. */
function disasterRows() {
  const none = () => [];
  const sim = {
    villagers: none,
    chronicle: none,
    yearlyRecords: none,
    buildings: none,
    disasterEvents,
    townEvents,
  } as unknown as SimBindings;
  return buildChronicleEntries(sim, 'disasters');
}

beforeEach(() => {
  init(42);
});

describe('debug fire', () => {
  it('sets a finished building alight, wrecks it, and burns what the household kept there', () => {
    const house = build('woodenHouse', -5, 2);
    tick();
    const larder =
      settlement().agentView().world.getComponent(house.entity, HomeStock) ??
      settlement().agentView().world.addComponent(house.entity, HomeStock);
    larder.foodKg = 12;
    larder.firewoodKg = 8;
    expect(renderState().buildings.find((b) => b.x === house.x && b.y === house.y)!.burning).toBe(false);

    const event = triggerDisaster('fire');

    expect(renderState().buildings.find((b) => b.x === house.x && b.y === house.y)!.burning).toBe(true);
    expect(house.b.state).toBe('damaged');
    expect(house.b.condition).toBeLessThanOrEqual(0.2);
    expect([larder.foodKg, larder.firewoodKg]).toEqual([0, 0]);
    expect(event.foodLost).toBe(12);
    expect(renderState().fires).toContainEqual({ x: event.x, y: event.y });
  });

  it('takes the next standing building on a second click, not the one already burning', () => {
    const a = build('woodenHouse', -5, 2);
    const b = build('hunterLodge', 0, -4);
    triggerDisaster('fire');
    expect([a.b.state, b.b.state]).toEqual(['damaged', 'active']);
    triggerDisaster('fire');
    expect(b.b.state).toBe('damaged');
  });

  it('reaches a house on the edge of the town, 30 tiles from the camp', () => {
    const house = build('woodenHouse', 30, 0);
    const event = triggerDisaster('fire');
    expect(event.description).toBe('Fire breaks out in the wooden house');
    expect(event).toMatchObject({ x: house.x, y: house.y });
    expect(house.b.state).toBe('damaged');
    expect(renderState().buildings.find((b) => b.x === house.x && b.y === house.y)!.burning).toBe(true);
  });

  it('is listed first in the chronicle, above another fire of the same minute', () => {
    build('woodenHouse', -5, 2);
    build('hunterLodge', 0, -4);
    const [first, second] = [triggerDisaster('fire'), triggerDisaster('fire')];
    expect(second.tick).toBe(first.tick);
    expect(disasterRows().map((e) => e.decision)).toEqual([second.description, first.description]);
  });

  it('spreads to a house next door over the following days, then burns out where it stood', () => {
    build('woodenHouse', -6, 2);
    const next = build('woodenHouse', -4, 2);
    triggerDisaster('fire');
    expect(next.b.state).toBe('active');
    // 3 days a tile, tile to tile through two houses. Watched day by day: the
    // council may have a burnt house repaired within the week.
    let worst = next.b.condition;
    for (let day = 0; day < 12; day++) {
      runDays(1);
      worst = Math.min(worst, next.b.condition);
    }
    expect(worst).toBeLessThanOrEqual(0.2);
    expect(disasters().burning).toEqual([]);
    // The rows of the days after also point at the town, not at the map corner.
    const camp = settlement().getCamp();
    const later = townEvents().filter((e) => /burnt out/.test(e.text));
    expect(later.length).toBeGreaterThan(0);
    for (const e of later) {
      expect(Math.abs(e.x! - camp.x)).toBeLessThanOrEqual(6);
      expect(Math.abs(e.y! - camp.y)).toBeLessThanOrEqual(6);
      expect(e.tick).toBeGreaterThan(0);
    }
  });

  it('can burn a building again once it has been repaired', () => {
    const lodge = build('hunterLodge', 0, -4);
    triggerDisaster('fire');
    runDays(5);
    expect(disasters().burning).toEqual([]);
    lodge.b.state = 'active';
    lodge.b.condition = 1;
    triggerDisaster('fire');
    expect(lodge.b.state).toBe('damaged');
  });

  it('burns a house the storms have damaged, not the camp beside it', () => {
    const house = build('woodenHouse', -5, 2);
    for (let i = 0; i < 4; i++) triggerDisaster('storm');
    expect(house.b.state).toBe('damaged');
    const stores = settlement().state.food;

    const event = triggerDisaster('fire');

    expect(event.description).toBe('Fire breaks out in the wooden house');
    expect(house.b.condition).toBeLessThanOrEqual(0.2);
    expect(settlement().state.food).toBe(stores);
  });

  it('takes what a storehouse holds once, however many of its tiles catch', () => {
    const { entity } = build('storehouse', -5, 2);
    for (let i = 0; i < 60; i++) tick(); // in use from the hour on
    const shelves = settlement().agentView().world.getComponent(entity, Stockpile)!;
    const stores = settlement().state.food;
    shelves.stacks.set('food', { quantity: stores * 0.25, spoilageTicks: 0 });
    expect(triggerDisaster('fire').foodLost).toBe(Math.round(stores * 0.25));
    expect(settlement().state.food).toBeCloseTo(stores * 0.75, 6);
    // Nothing else built: the camp burns, not the store's next tile.
    expect(triggerDisaster('fire').description).toMatch(/in the camp/);
    expect(settlement().state.food).toBeCloseTo(stores * 0.75 * 0.75, 6);
    expect(renderState().fires).toHaveLength(2);
  });

  it('burns the camp and a quarter of its stores while nothing is built', () => {
    const before = settlement().state.food;
    const event = triggerDisaster('fire');
    expect(renderState().fires).toEqual([{ x: event.x, y: event.y }]);
    expect(settlement().state.food).toBeCloseTo(before * 0.75, 6);
    expect(event.foodLost).toBe(Math.round(before * 0.25));
  });

  it('says nothing is left to burn once the whole camp is alight', () => {
    // A camp of 4x4 tiles, one a click, and nothing built.
    for (let i = 0; i < 16; i++) triggerDisaster('fire');
    const burning = renderState().fires.length;
    const event = triggerDisaster('fire');
    expect(renderState().fires).toHaveLength(burning);
    expect(event.description).toBe('Fire: nothing left to burn');
  });
});

describe('debug disease', () => {
  it('seeds cases that go on spreading through the town', () => {
    expect(disasters().infected).toBe(0);
    triggerDisaster('disease');
    const seeded = disasters().infected;
    expect(seeded).toBeGreaterThanOrEqual(1);
    expect(seeded).toBeLessThan(settlement().getState().population);
    runDays(3);
    expect(disasters().infected).toBeGreaterThan(seeded);
  });

  it('never infects more people than live in the town', () => {
    for (let i = 0; i < 20; i++) triggerDisaster('disease');
    expect(disasters().infected).toBeLessThanOrEqual(settlement().getState().population);
  });
});

describe('debug storm and flood', () => {
  it('a storm wears every standing building and flattens part of the crop', () => {
    const houses = [build('woodenHouse', -5, 2), build('hunterLodge', 9, -9)];
    const crop = disasters().standingCrop;
    triggerDisaster('storm');
    for (const h of houses) expect(h.b.condition).toBeLessThan(0.95);
    expect(disasters().standingCrop).toBeLessThan(crop);
  });

  /** The dry tile beside the river nearest the camp, from the camp. */
  const riverside = (): { dx: number; dy: number } => {
    const { x, y } = settlement().getCamp();
    const map = ww.currentWorld!;
    const away = (t: { x: number; y: number }): number => Math.hypot(t.x - x, t.y - y);
    const bank = map.tiles
      .filter(
        (t) =>
          t.terrain !== 'water' &&
          [1, -1].some((d) => map.getTile(t.x + d, t.y)?.river || map.getTile(t.x, t.y + d)?.river),
      )
      .reduce((near, t) => (away(t) < away(near) ? t : near));
    return { dx: bank.x - x, dy: bank.y - y };
  };

  it('a flood wears the building by the river, not the one by the camp, and says so', () => {
    const { dx, dy } = riverside();
    const [bank, camp] = [build('woodenHouse', dx, dy), build('woodenHouse', -5, 2)];
    const event = triggerDisaster('flood');
    expect(bank.b.condition).toBeLessThan(0.95);
    expect(camp.b.condition).toBe(1);
    expect(event.description).toMatch(/^The river floods: 1 building under water/);
    expect(bank.b.footprint.map((f) => `${bank.x + f.dx},${bank.y + f.dy}`)).toContain(`${event.x},${event.y}`);
  });

  it('a flood that reaches nothing of the town costs it nothing and points at the river', () => {
    const house = build('woodenHouse', -5, 2);
    const crop = disasters().standingCrop;
    const event = triggerDisaster('flood');
    expect(house.b.condition).toBe(1);
    expect(disasters().standingCrop).toBe(crop);
    expect(event.description).toBe('The river floods, clear of the town');
    expect(ww.currentWorld!.getTile(event.x!, event.y!)?.river).toBe(true);
  });
});

describe('debug cold snap', () => {
  const warmth = () => {
    const alive = settlement().getVillagers();
    return alive.reduce((sum, v) => sum + v.warmth, 0) / alive.length;
  };

  it('drops the temperature below the cold line, chills the villagers, and passes', () => {
    runDays(20);
    expect(warmth()).toBeGreaterThan(0.95);
    triggerDisaster('cold');
    const line = simData.disasters.cold.temperatureThresholdC;
    expect(climateSnapshot().temperature).toBeLessThanOrEqual(line);
    runDays(1);
    // Still freezing the day after: the snap is weather, not one bad minute.
    expect(climateSnapshot().temperature).toBeLessThanOrEqual(line);
    expect(warmth()).toBeLessThan(0.9);
    runDays(simData.disasters.cold.snapDays);
    expect(climateSnapshot().temperature).toBeGreaterThan(line);
  });

  it('lasts as long in a loaded game as in the one it was saved from', async () => {
    triggerDisaster('cold');
    await load(await save());
    runDays(1);
    expect(climateSnapshot().temperature).toBeLessThanOrEqual(simData.disasters.cold.temperatureThresholdC);
  });
});

describe('debug wolf attack', () => {
  it('takes animals from the herd', () => {
    const before = herd();
    expect(before).toBeGreaterThan(0);
    triggerDisaster('wolf');
    expect(herd()).toBeLessThan(before);
  });

  it('takes a villager when there is no herd', () => {
    for (let i = 0; i < 20 && herd() > 0; i++) triggerDisaster('wolf');
    expect(herd()).toBe(0);
    const alive = villagers().filter((v) => !v.dead).length;
    const event = triggerDisaster('wolf');
    const now = villagers();
    expect(now.filter((v) => !v.dead)).toHaveLength(alive - 1);
    expect(now.some((v) => v.causeOfDeath === 'wolf')).toBe(true);
    expect(event.populationLost).toBe(1);
  });
});

describe('debug blight', () => {
  it('kills part of the standing crop', () => {
    triggerDisaster('blight');
    expect(disasters().standingCrop).toBeLessThan(0.9);
  });

  it('does not report a cost that rounds to nothing once the crop is all but gone', () => {
    for (let i = 0; i < 30; i++) triggerDisaster('blight');
    expect(triggerDisaster('blight').description).toBe('Blight in the fields');
  });
});

describe('the other disasters the worker accepts', () => {
  it('famine empties the store below the famine line', () => {
    const before = settlement().state.food;
    const event = triggerDisaster('famine');
    expect(settlement().state.food).toBeLessThan(before);
    expect(event.foodLost).toBeGreaterThan(0);
    expect(disasters().famineActive).toBe(true);
    runDays(1);
    expect(disasters().famineActive).toBe(true);
  });

  it('livestock disease kills animals and a work accident kills a worker', () => {
    const animals = herd();
    triggerDisaster('livestock');
    expect(herd()).toBeLessThan(animals);
    expect(triggerDisaster('accident').populationLost).toBe(1);
  });
});

describe('chronicle rows of the menu', () => {
  it('every button writes one row, dated now, with a place on the map near the town', () => {
    build('woodenHouse', -5, 2);
    runDays(1);
    const now = settlement().getTickCount();
    const camp = settlement().getCamp();
    for (const { type } of DEBUG_DISASTERS) {
      const before = disasterRows().length;
      const event = triggerDisaster(type);
      const rows = disasterRows();
      expect(rows, type).toHaveLength(before + 1);
      const row = rows.find((r) => r.decision === event.description)!;
      expect(row.tick).toBe(now);
      expect(jumpTarget(row), type).toBe(`tile:${event.x},${event.y}`);
      expect(Math.hypot(event.x! - camp.x, event.y! - camp.y), type).toBeLessThan(40);
      expect(event.description).not.toMatch(/triggered/);
    }
  });

  it('shows on a paused map: the worker posts the struck town without waiting for a tick', async () => {
    const posted: Array<{ type: string; tickCount?: number; state?: { fires?: unknown[] } }> = [];
    let send: (e: { data: unknown }) => void | Promise<void> = () => {};
    attachWorkerBridge({
      postMessage: (m) => void posted.push(m as (typeof posted)[number]),
      addEventListener: (_type, listener) => void (send = listener),
    });
    await send({ data: { kind: 'init', seed: 42, id: 1 } });
    posted.length = 0;
    await send({ data: { kind: 'triggerDisaster', type: 'fire', id: 2 } });
    expect(posted.map((m) => m.type)).toEqual(['disasterResult', 'tickResult']);
    expect(posted[1]!.tickCount).toBe(0);
    expect(posted[1]!.state!.fires).toHaveLength(1);
  });

  it('strikes a world nobody lives in without failing or inventing victims', () => {
    init(42, { settlers: 0 });
    for (const { type } of DEBUG_DISASTERS) {
      expect(triggerDisaster(type).populationLost, type).toBe(0);
      tick();
    }
    expect(disasters().infected).toBe(0);
    expect(settlement().getState().population).toBe(0);
  });

  it('a click never touches the natural census', () => {
    for (const { type } of DEBUG_DISASTERS) triggerDisaster(type);
    expect(settlement().getDisasterEvents()).toEqual([]);
  });
});
