import { describe, it, expect, beforeAll } from 'vitest';
import {
  init,
  tick,
  getState,
  villagers,
  villager,
  tile,
  ecologyState,
  climateSnapshot,
  chronicle,
  disasterEvents,
  yearlyRecords,
  triggerDisaster,
  save,
  load,
  villagerPosition,
  animals,
  animal,
  buildings,
  building,
  buildingAt,
  treeAt,
  villagerAgent,
  buildingAgent,
  townEvents,
  getDeathsByCause,
} from '../../src/worker/index.js';
import { handleMessage } from '../../src/worker/router.js';
import { ww } from '../../src/worker/state.js';
import { ObserverUI } from '../../src/ui/observer.js';
import { Clothing, Villager } from '../../src/sim/villager.js';
import { Hauling } from '../../src/sim/haul.js';
import { HomeStock } from '../../src/sim/home-stock.js';
import { goodsName } from '../../src/sim/items.js';
import { Stockpile } from '../../src/sim/storage.js';
import simData from '../../data/tuning.js';
import { buildingType } from '../../src/sim/building.js';
import type {
  AnimalDetail,
  BuildingDetail,
  SimBindings,
  TileDetail,
  TreeDetail,
  VillagerDetail,
} from '../../src/ui/types.js';

function bindings(): SimBindings {
  return {
    init,
    tick,
    getState: () => getState(),
    world: () => {
      throw new Error('world: not used');
    },
    villagers,
    villager,
    villagerPosition,
    tile,
    animals,
    animal,
    buildings,
    building,
    buildingAt,
    treeAt,
    ecologyState,
    climateSnapshot,
    chronicle,
    disasterEvents,
    yearlyRecords,
    getDeathsByCause,
    triggerDisaster,
    save,
    load,
    villagerAgent,
    buildingDetail: buildingAgent,
    townEvents,
  };
}

const NEEDS = ['hunger', 'thirst', 'warmth', 'rest', 'health', 'social', 'safety', 'mood'];
/** One game month: the council has run and needs have moved off their start values. */
const MONTH = 43_200;
/** Sample at midday, not at the month's midnight: villagers sleep the night
 *  through, so rest is back at 1 by midnight and only drains in daylight. */
const HALF_DAY = 720;

/** Building ids of the town's houses, in home order. */
const housing = (): number[] =>
  ww.settlement!.getBuildingSites().flatMap((b, i) => (buildingType(b.typeId).category === 'housing' ? [i] : []));

beforeAll(() => {
  init(42);
  for (let t = 0; t < MONTH + HALF_DAY; t++) tick();
}, 120_000);

describe('inspector: villager', () => {
  it('needs bars are non-null and carry the sim values of that villager', () => {
    const ui = new ObserverUI(bindings());
    ui.selectVillager(0);
    const v = ui.inspector().detail as VillagerDetail;
    expect(v.needs).not.toBeNull();
    const byId = new Map(v.needs!.map((n) => [n.id, n.value]));
    for (const n of NEEDS) expect(byId.has(n as never)).toBe(true);

    // Independent read of the same villager straight from the settlement.
    const entity = ww.settlement!.agentView().entityOf(0);
    const sim = ww.settlement!.getVillagers().find((x) => x.entity === entity)!;
    expect(sim.name).toBe(v.name);
    expect(byId.get('hunger')).toBe(sim.hunger);
    expect(byId.get('thirst')).toBe(sim.thirst);
    expect(byId.get('warmth')).toBe(sim.warmth);
    expect(byId.get('rest')).toBe(sim.rest);
    expect(byId.get('health')).toBe(sim.health);
    expect(byId.get('mood')).toBe(sim.mood);
    // A month in, needs have moved: not every bar sits at the default 1.
    expect(v.needs!.some((n) => n.value < 1)).toBe(true);
  });

  it('shows goal, plan, diet, skills, traits, home and life history', () => {
    const ui = new ObserverUI(bindings());
    ui.selectVillager(0);
    const v = ui.inspector().detail as VillagerDetail;
    const a = v.agent!;
    expect(a).not.toBeNull();
    expect(a.diet.caloriesPerDay).toBeGreaterThan(0);
    expect(a.diet.variety).toBe(a.diet.foods.length);
    // The food store the hunger need draws on, in days for the whole town.
    const s = ww.settlement!;
    expect(a.diet.foodDaysInStore).toBe(Math.floor(s.getFood() / (s.getPopulation() * 0.1)));
    expect(a.diet.foodDaysInStore).toBeGreaterThan(0);
    expect(Object.keys(a.skills)).toContain('farming');
    expect(Object.keys(a.traits)).toContain('diligence');
    expect(v.currentPlan).toEqual(a.plan);
    // Villager 0 is a founder: they arrived as an adult, they were not born in town.
    expect(v.mother).toBeNull();
    expect(v.lifeHistory[0].event).toBe('Arrived with the founders');
    const html = ui.inspectorHtml();
    for (const n of NEEDS) expect(html).toContain(`data-need="${n}"`);
    expect(html).toContain('kcal/day');
    expect(html).toContain('Relationships');
  });

  it('a migrant who joined in the first month is a villager whose history says they arrived as a migrant', () => {
    // The first migrant group is considered at month 1 (Settlement.admitSettlers).
    const migrant = villagers().find((r) => r.mother === null && r.father === null && r.bornTick > 0);
    expect(migrant).toBeDefined();
    const ui = new ObserverUI(bindings());
    ui.selectVillager(migrant!.id);
    const v = ui.inspector().detail as VillagerDetail;
    expect(v.lifeHistory[0]).toEqual({ tick: migrant!.bornTick, event: 'Arrived as a migrant' });
    expect(v.agent).not.toBeNull(); // a living, thinking villager, not a number in a stock
  });

  it('Home names the tent a camp dweller sleeps in, and the house a housed one does', () => {
    const { world, entityOf } = ww.settlement!.agentView();
    const tents = 3; // data/sim.json settlement.startingHouses: homes 0..2 are the camp tents
    const houses = ww.settlement!.getBuildingSites().filter((s) => buildingType(s.typeId).category === 'housing');
    let tentDwellers = 0;
    for (const r of villagers().filter((x) => !x.dead)) {
      const home = world.getComponent(entityOf(r.id)!, Villager)!.home;
      const label = villagerAgent(r.id)!.home;
      if (home === null) expect(label).toBeNull();
      else if (home < tents) {
        tentDwellers++;
        expect(label).toBe(`tent #${home + 1}`);
      } else expect(label).toBe(`${houses[home - tents]?.typeId ?? 'house'} #${home - tents + 1}`);
    }
    expect(tentDwellers).toBeGreaterThan(0);
  });

  it('the worker answers getVillagerAgent on demand', async () => {
    const reply = await handleMessage({ kind: 'getVillagerAgent', id: 7, target: 0 });
    expect(reply.type).toBe('villagerAgentResult');
    expect(reply.id).toBe(7);
    expect(reply.target).toBe(0);
    const agent = reply.agent as { needs: unknown[] };
    expect(agent.needs).toHaveLength(9);
    const missing = await handleMessage({ kind: 'getVillagerAgent', target: 999_999 });
    expect(missing.agent).toBeNull();
  });
});

describe('inspector: other kinds', () => {
  it('animals show species, behaviour, sex, age and hunger', () => {
    const a = animals()[0];
    const ui = new ObserverUI(bindings());
    ui.selectAnimal(a.id);
    const d = ui.inspector().detail as AnimalDetail;
    expect(d.species).toBe(a.species);
    expect(d.state).toBe(a.state);
    expect(d.sex === 'female' || d.sex === 'male').toBe(true);
    expect(d.ageDays).toBe(a.ageDays);
    expect(d.home).not.toBeNull();
  });

  it('buildings show state, condition, stock, workers and residents', () => {
    expect(buildingAgent(0)).not.toBeNull();
    const ui = new ObserverUI(bindings());
    ui.selectBuilding(0);
    const d = ui.inspector().detail as BuildingDetail;
    const site = ww.settlement!.getBuildingSites()[0];
    expect(d.live!.typeId).toBe(site.typeId);
    expect(d.live!.state).toBe(site.state);
    expect(d.live!.condition).toBeGreaterThan(0);
    expect(Array.isArray(d.live!.stock)).toBe(true);
    expect(Array.isArray(d.live!.workers)).toBe(true);
    expect(Array.isArray(d.live!.residents)).toBe(true);
    expect(ui.inspectorHtml()).toContain('Residents');
  });

  it('a lived-in house shows its residents and its own food and firewood', () => {
    const homes = ww.settlement!.getHomeStocks();
    const tents = simData.settlement.startingHouses;
    const lived = homes.find((h) => h.home >= tents && h.residents > 0)!;
    const site = housing()[lived.home - tents];
    const ui = new ObserverUI(bindings());
    ui.selectBuilding(site);
    const live = (ui.inspector().detail as BuildingDetail).live!;
    expect(live.residents).toHaveLength(lived.residents);
    expect(live.homeStock).toMatchObject({ foodKg: lived.foodKg, firewoodKg: lived.firewoodKg });
    expect(lived.foodKg).toBeGreaterThan(0);
    const days = Math.floor(lived.foodKg / (lived.residents * 0.1) + 1e-9);
    expect(ui.inspectorHtml()).toContain(`${lived.foodKg.toFixed(1)} kg food (${days} day`);
    // A resident shows the same home stock, and a workshop none.
    ui.selectVillager(live.residents[0].id!);
    expect((ui.inspector().detail as VillagerDetail).agent!.homeStock).toEqual(live.homeStock);
    const workshop = ww.settlement!.getBuildingSites().findIndex((b) => buildingType(b.typeId).category !== 'housing');
    expect(buildingAgent(workshop)!.homeStock).toBeNull();
  });

  it('a villager fetching for its home shows the trip as its goal', () => {
    const settlement = ww.settlement!;
    for (const [, stock] of settlement.agentView().world.query(HomeStock)) stock.foodKg = 0;
    let hauler: number | null = null;
    for (let t = 0; t < 120 && hauler === null; t++) {
      tick();
      hauler =
        settlement.getState().construction!.hauls.find((h) => h.kind === 'home' && h.state === 'carrying')?.hauler ??
        null;
    }
    const ui = new ObserverUI(bindings());
    ui.selectVillager(hauler!);
    const v = ui.inspector().detail as VillagerDetail;
    expect(v.currentGoal).toBe('fetch food for the home');
    expect(v.currentPlan[v.agent!.planStep]).toBe('carry food home');
    expect(ui.inspectorHtml()).toMatch(/Carrying:<\/b> \d+ food → home/);
  });

  it('a villager shows its coat, and a trip for a new one as its goal', () => {
    const { world, entityOf } = ww.settlement!.agentView();
    const ui = new ObserverUI(bindings());
    const wearer = ww
      .settlement!.getState()
      .construction!.positions.map(([id]) => id)
      .find((id) => world.getComponent(entityOf(id)!, Hauling)!.jobEntity === null)!;
    const coat = world.getComponent(entityOf(wearer)!, Clothing)!;
    const html = (condition: number): string => {
      coat.condition = condition;
      ui.selectVillager(wearer);
      return ui.inspectorHtml();
    };
    expect(html(0.82)).toMatch(/Coat:<\/b> 82%</);
    expect(html(0)).toMatch(/Coat:<\/b> none, needs a new one</);
    expect(html(0.2)).toMatch(/Coat:<\/b> 20%, worn out, needs a new one</);
    // The founders' cart brought coats: the wearer goes for one by day.
    let goal: string | null = null;
    for (let t = 0; t < 1440 && goal !== 'fetch a new coat'; t++) {
      tick();
      goal = villagerAgent(wearer)!.currentGoal;
    }
    expect(goal).toBe('fetch a new coat');
    for (let t = 0; t < 200 && coat.condition < 1; t++) tick();
    ui.selectVillager(wearer);
    expect(ui.inspectorHtml()).toMatch(/Coat:<\/b> 100%</);
  });

  it('tiles show fertility, moisture, forest and deposits', () => {
    const ui = new ObserverUI(bindings());
    ui.selectTile(10, 12);
    const d = ui.inspector().detail as TileDetail;
    const t = tile(10, 12)!;
    expect(d.fertility).toBe(t.fertility);
    expect(d.moisture).toBe(t.moisture);
    expect(d.forestDensity).toBe(t.forestDensity);
    expect(d.deposit).toBe(t.deposit);
    expect(ui.inspectorHtml()).toContain('Deposits');
  });

  it('trees show species, age and stage', () => {
    const w = getState().world;
    let found: { x: number; y: number } | null = null;
    for (let i = 0; i < w.tileCount && !found; i++) {
      const x = i % w.width;
      const y = Math.floor(i / w.width);
      if (treeAt(x, y)) found = { x, y };
    }
    expect(found).not.toBeNull();
    const ui = new ObserverUI(bindings());
    ui.selectTree(found!.x, found!.y);
    const d = ui.inspector().detail as TreeDetail;
    expect(d.species).toBe('pine');
    expect(d.age).toBe(tile(found!.x, found!.y)!.forestAge);
    expect(d.stageName).toBe(treeAt(found!.x, found!.y)!.stageName);
  });
});

// Last: it ticks the shared world on until someone hauls.
describe('inspector: a hauler shows what it carries', () => {
  it('the Carrying row names the good and how much, and says where it is going', () => {
    const s = ww.settlement!;
    let carrier: ReturnType<typeof s.getVillagers>[number] | undefined;
    for (let t = 0; t < 1440 && !carrier; t++) {
      tick();
      // A load of its work's goods; food and firewood go home (tested above).
      carrier = s
        .getVillagers()
        .find((v) => v.carryingItem !== null && v.carryingItem !== 'food' && v.carryingItem !== 'firewood');
    }
    expect(carrier, 'nobody carried a load within a game day').toBeDefined();
    const id = s.agentView().genealogyOf(carrier!.entity)!;
    const ui = new ObserverUI(bindings());
    ui.selectVillager(id);
    const carried = (ui.inspector().detail as VillagerDetail).agent!.inventory;
    const load = carried.find((i) => i.type === carrier!.carryingItem)!;
    expect(load.quantity).toBeGreaterThan(0);
    const html = ui.inspectorHtml();
    expect(html).toContain(`${load.quantity} ${load.type} → stockpile`);
  });
});

/** The Work row's text in the inspector html. */
function workRow(html: string): string {
  return /Work:<\/b>\s*([^<]*)/.exec(html)?.[1] ?? html;
}

// Last: it ticks the shared world on until someone works. A worker standing at
// its workshop shows its work advancing: watched frames of it on the same tile
// still differ.
describe('inspector: a worker at work shows its next load filling', () => {
  it('the Work row reads "next load N%" and N rises while it works', () => {
    const s = ww.settlement!;
    let worker: number | undefined;
    for (let t = 0; t < 1440 && worker === undefined; t++) {
      tick();
      worker = s.getVillagers().find((v) => !v.dead && (s.workProgress(v.entity) ?? 1) < 0.5)?.entity;
    }
    expect(worker, 'nobody worked within a game day').toBeDefined();
    const id = s.agentView().genealogyOf(worker!)!;
    const ui = new ObserverUI(bindings());
    ui.selectVillager(id);
    const before = workRow(ui.inspectorHtml());
    const percent = (row: string): number => Number(/next load (\d+\.\d)%/.exec(row)?.[1] ?? NaN);
    expect(before).toMatch(/next load \d+\.\d%/);
    for (let t = 0; t < 30; t++) tick();
    expect(s.workProgress(worker!), 'still at work 30 ticks on').not.toBeNull();
    ui.selectVillager(id);
    const after = workRow(ui.inspectorHtml());
    expect(percent(after), `${before} -> ${after}`).toBeGreaterThan(percent(before));
  });

  it('the Work row of a logger at its tree reads "felling a tree N%"', () => {
    const s = ww.settlement!;
    let logger: number | undefined;
    // The woodcutter of the first week has filled the log store by now: the
    // axes come out again once the next buildings have used it up.
    for (let t = 0; t < 90 * 1440 && logger === undefined; t++) {
      tick();
      logger = s.getVillagers().find((v) => s.treeBeingFelled(v.entity) !== null)?.entity;
    }
    expect(logger, 'nobody felled a tree within 90 game days').toBeDefined();
    const ui = new ObserverUI(bindings());
    ui.selectVillager(s.agentView().genealogyOf(logger!)!);
    expect(workRow(ui.inspectorHtml())).toMatch(/felling a tree \d+\.\d%/);
  });
});

// Last: it ticks the shared world on until a couple has a living child.
describe('inspector: relationships and memories of a family', () => {
  const MAX_TICKS = 24 * MONTH;
  let parent: ReturnType<typeof villagers>[number] | undefined;

  beforeAll(() => {
    const living = (): ReturnType<typeof villagers> => villagers().filter((r) => !r.dead);
    const find = (): typeof parent => {
      const recs = villagers();
      return living().find((r) => r.spouse !== null && !recs[r.spouse]!.dead && r.children.some((c) => !recs[c]!.dead));
    };
    for (let t = 0; t < MAX_TICKS && !parent; t += 1440) {
      for (let i = 0; i < 1440; i++) tick();
      parent = find();
    }
  }, 300_000);

  it('a married villager with a child has spouse and child bonds and remembers the wedding and the birth', () => {
    expect(parent, 'no couple had a living child within 24 months').toBeDefined();
    const recs = villagers();
    const spouse = recs[parent!.spouse!]!;
    const child = recs[parent!.children.find((c) => !recs[c]!.dead)!]!;
    const a = villagerAgent(parent!.id)!;

    expect(a.relationships.length).toBeGreaterThanOrEqual(2);
    const bond = (kind: string, id: number): (typeof a.relationships)[number] | undefined =>
      a.relationships.find((r) => r.kind === kind && r.id === id);
    expect(bond('spouse', spouse.id)?.name).toBe(spouse.name);
    expect(bond('child', child.id)?.name).toBe(child.name);
    for (const r of a.relationships) expect(r.affinity).toBeGreaterThan(-1.0001);
    expect(bond('spouse', spouse.id)!.affinity).toBeGreaterThan(0);

    // And from the child's side the same family, the other way round.
    const c = villagerAgent(child.id)!;
    expect(c.relationships.find((r) => r.kind === 'parent' && r.id === parent!.id)).toBeDefined();

    expect(a.memories.length).toBeGreaterThanOrEqual(2);
    const birth = a.memories.find((m) => m.text.includes(child.name));
    expect(birth, JSON.stringify(a.memories)).toBeDefined();
    expect(birth!.tick).toBe(child.bornTick);
    expect(a.memories.find((m) => m.text.includes(spouse.name))).toBeDefined();
    // Newest first.
    for (let i = 1; i < a.memories.length; i++)
      expect(a.memories[i - 1].tick).toBeGreaterThanOrEqual(a.memories[i].tick);

    const ui = new ObserverUI(bindings());
    ui.selectVillager(parent!.id);
    const html = ui.inspectorHtml();
    const section = (title: string): string => html.split(`${title}</`)[1]?.split('</p>')[0] ?? '';
    expect(section('Relationships')).toContain(`${spouse.name} (spouse`);
    expect(section('Relationships')).toContain(`${child.name} (child`);
    expect(section('Memories')).toContain(child.name);
    expect(section('Memories')).not.toContain('—');
  });

  it('villagers who work side by side become friends, and the town remembers its storms and its houses', () => {
    const all = villagers()
      .filter((r) => !r.dead)
      .map((r) => villagerAgent(r.id)!);
    expect(all.some((a) => a.relationships.some((r) => r.kind === 'friend'))).toBe(true);
    const memories = all.flatMap((a) => a.memories.map((m) => m.text));
    expect(
      memories.some((t) => /^Helped finish the /.test(t)),
      memories.slice(0, 20).join('; '),
    ).toBe(true);

    // A storm now is the newest memory of everyone alive to see it.
    const storm = triggerDisaster('storm');
    for (const r of villagers().filter((x) => !x.dead)) {
      expect(villagerAgent(r.id)!.memories[0]).toEqual({ tick: storm.tick, text: 'Weathered the storm' });
    }
  });
});

// Last: by now the council of seed 42 has built both kinds of store.
describe('inspector: a storehouse or cellar shows its stock and its room', () => {
  it.each([
    ['storehouse', 3000],
    ['cellar', 2000],
  ])('a %s: what lies in it, and how much of its %i kg that fills', (typeId, capacityKg) => {
    const site = ww.settlement!.getBuildingSites().findIndex((b) => b.typeId === typeId && b.state === 'active');
    expect(site, `no ${typeId} stands`).toBeGreaterThanOrEqual(0);
    const ui = new ObserverUI(bindings());
    ui.selectBuilding(site);
    const { stock, storage } = (ui.inspector().detail as BuildingDetail).live!;
    expect(stock.length).toBeGreaterThan(0);
    const kg = stock.reduce(
      (sum, s) => sum + s.quantity * (simData.items.find((i) => i.id === s.type)?.weightKg ?? 1),
      0,
    );
    expect(storage!.storedKg).toBeCloseTo(kg, 6);
    expect(ui.inspectorHtml()).toContain(`${Math.round(kg)} of ${capacityKg} kg`);
    const shown = /Stock:<\/b>\s*([^<]*)/.exec(ui.inspectorHtml())![1].split(', ');
    expect(shown.map((entry) => entry.slice(entry.indexOf(' ') + 1))).toEqual(
      stock.filter((s) => s.quantity >= 0.05).map((s) => goodsName(s.type)),
    );
    expect(shown.filter((entry) => entry.startsWith('0.0 '))).toEqual([]);
    const house = housing()[0];
    ui.selectBuilding(house);
    expect((ui.inspector().detail as BuildingDetail).live!.storage).toBeNull();
    expect(ui.inspectorHtml()).not.toMatch(/of \d+ kg/);
  });

  it('names the goods in words, never by their ids', () => {
    const site = ww.settlement!.getBuildingSites().findIndex((b) => b.typeId === 'cellar' && b.state === 'active');
    const { entity } = ww.settlement!.getBuildingSites()[site];
    const { stacks } = ww.settlement!.agentView().world.getComponent(entity, Stockpile)!;
    for (const id of ['wildFood', 'driedFood', 'ironOre']) stacks.set(id, { quantity: 2, spoilageTicks: 0 });
    const ui = new ObserverUI(bindings());
    ui.selectBuilding(site);
    for (const name of ['2 wild food', '2 dried food', '2 iron ore']) expect(ui.inspectorHtml()).toContain(name);
  });
});
