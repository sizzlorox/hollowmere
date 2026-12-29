import { describe, it, expect, vi } from 'vitest';
import { init, tick } from '../../src/worker/lifecycle.js';
import { ww } from '../../src/worker/state.js';
import { renderState, streamRenderState, cropStage, type SimRenderState } from '../../src/worker/render-state.js';
import { directionOf } from '../../src/worker/facing.js';
import { isLivestockId, PEN_H, PEN_W } from '../../src/worker/render-livestock.js';
import { animal, triggerDisaster } from '../../src/worker/handlers.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from '../../src/sim/config.js';
import type { WorldState } from '../../src/sim/settlement.js';
import { Building, buildingType } from '../../src/sim/building.js';
import { Camera } from '../../src/renderer/camera.js';
import { ANIMAL_ENTITY_ID_OFFSET, buildEntities } from '../../src/renderer/sim-feed.js';
import { computeVisibleFrame, SEASONS } from '../../src/renderer/frame.js';
import { fitTown } from '../../src/renderer/town-frame.js';

/** Tiles with a tree in the live ecology, as "x,y=stage". */
function ecologyTrees(): Set<string> {
  const w = ww.currentWorld!;
  const stages = ww.ecology!.getState().treeStage;
  const out = new Set<string>();
  stages.forEach((s, i) => {
    if (s >= 0) out.add(`${i % w.width},${Math.floor(i / w.width)}=${s}`);
  });
  return out;
}

/** Apply a stream message's tree payload to a client-side copy. */
function applyTrees(client: Map<string, number>, s: SimRenderState): void {
  if (s.trees.full) client.clear();
  for (const t of s.trees.tiles) {
    const k = `${t.x},${t.y}`;
    if (t.stage < 0) client.delete(k);
    else client.set(k, t.stage);
  }
}

describe('renderState: the live world snapshot for seed 42', () => {
  it('contains the 8 starting villagers, every ecology tree and every ecology animal', () => {
    init(42);
    const s = renderState();

    expect(s.villagers.filter((v) => !v.dead)).toHaveLength(8);

    const trees = new Set(s.trees.tiles.map((t) => `${t.x},${t.y}=${t.stage}`));
    const eco = ecologyTrees();
    expect(eco.size).toBeGreaterThan(0);
    expect(s.trees.full).toBe(true);
    expect(s.trees.tiles).toHaveLength(eco.size);
    expect(trees).toEqual(eco);

    const animals = ww.ecology!.animals();
    expect(animals.length).toBeGreaterThan(0);
    // Every wild animal is the ecology's; the rest are the settlers' herd.
    const wild = s.animals.filter((a) => !isLivestockId(a.id));
    expect(wild).toHaveLength(animals.length);
    const byId = new Map(wild.map((a) => [a.id, a]));
    for (const a of animals) {
      const r = byId.get(a.id);
      expect(r, `animal ${a.id}`).toBeDefined();
      expect(r!.species).toBe(a.species);
      expect([r!.x, r!.y]).toEqual([a.x, a.y]);
      expect(r!.state).toBe(a.state);
      expect(r!.direction).toBeGreaterThanOrEqual(0);
      expect(r!.direction).toBeLessThan(8);
    }
  });

  // A frame used to copy the whole ecology save state (every tile, the herd,
  // fish, yearly records) only to read the trees, on every call.
  it('reads the trees without serialising the ecology, and still sees one felled', () => {
    init(42);
    const before = renderState().trees.tiles;
    const serialise = vi.spyOn(ww.ecology!, 'getState');
    expect(ww.ecology!.trees.clearGround([before[0]])).toBe(1);
    const after = renderState().trees.tiles;
    expect(serialise).not.toHaveBeenCalled();
    expect(after).toEqual(before.slice(1));
  });

  it('without trees is the same frame, reporting no tree change', () => {
    init(42);
    for (let i = 0; i < 600; i++) tick();
    const { trees: listed, ...full } = renderState();
    const { trees, ...rest } = renderState({ trees: false });
    expect(listed.tiles.length).toBeGreaterThan(0);
    // A diff, not an empty full list: a client applying it keeps its trees.
    expect(trees).toEqual({ full: false, tiles: [] });
    expect(rest).toEqual(full);
  });

  it('sends villagers with previous and current positions', () => {
    init(3); // opens with a house and a lodge, both of wood
    const first = streamRenderState();
    for (const v of first.villagers) {
      expect([v.prevX, v.prevY]).toEqual([v.x, v.y]);
    }
    // The founders carry the first wood to the sites, slowed by it, then walk
    // home to bed.
    let last = first;
    const walked = new Map(first.villagers.map((v) => [v.id, 0]));
    for (let i = 0; i < 60; i++) {
      tick();
      const before = new Map(last.villagers.map((v) => [v.id, v]));
      const next = streamRenderState();
      // prev is the position the client last received, so it can interpolate.
      for (const v of next.villagers) {
        const b = before.get(v.id)!;
        expect([v.prevX, v.prevY]).toEqual([b.x, b.y]);
        if (v.x !== v.prevX || v.y !== v.prevY) walked.set(v.id, walked.get(v.id)! + 1);
      }
      last = next;
    }
    expect([...walked.values()].filter((tiles) => tiles > 0).length).toBeGreaterThan(first.villagers.length / 2);
    // Nobody stalled where the haul ended: everyone is back at the tent.
    const start = new Map(first.villagers.map((v) => [v.id, [v.x, v.y]]));
    for (const v of last.villagers) expect([v.x, v.y], `villager ${v.id}`).toEqual(start.get(v.id));
  });

  it('says how long a step takes a carrier under a load, also on the ticks it makes none', () => {
    init(3); // the founders carry the first wood to the sites
    let paused = 0;
    let last = streamRenderState();
    for (let i = 0; i < 30; i++) {
      tick();
      const next = streamRenderState();
      for (const v of next.villagers) {
        if (!v.carrying) expect(v.stepTicks).toBeUndefined();
        if (v.stepTicks === undefined) continue;
        expect(v.stepTicks).toBeGreaterThan(1);
        const before = last.villagers.find((b) => b.id === v.id)!;
        if (before.stepTicks !== undefined && before.x === v.x && before.y === v.y) paused++;
      }
      last = next;
    }
    expect(paused).toBeGreaterThan(0);
  });

  it('sends buildings with id, type, stage and footprint once the council places one', () => {
    init(42);
    let s = renderState();
    for (let i = 0; i < 24 * 60 * 40 && s.buildings.length === 0; i++) {
      tick();
      if (i % 600 === 0) s = renderState();
    }
    s = renderState();
    expect(s.buildings.length).toBeGreaterThan(0);
    for (const b of s.buildings) {
      expect(typeof b.id).toBe('number');
      expect(typeof b.typeId).toBe('string');
      expect(b.stage).toMatch(
        /^(planned|cleared|materials delivered|under construction|active|damaged|abandoned|ruin)$/,
      );
      expect(b.footprint.length).toBeGreaterThan(0);
    }
  });
});

/** The default play view: a 1280x800 canvas with the camera where
 *  FrameRenderSystem puts it (the town framed in the clear map). */
const VIEW_W = 1280;
const VIEW_H = 800;
/** The map the HUD rows, inspector and folded panel tabs leave clear at
 *  1280x800 (scripts/check-framing.mjs measures the real page). */
const CLEAR = { left: 0, top: 130, right: VIEW_W, bottom: 765 };

/** Animals the default view draws in the clear map, by render id. */
function animalsInDefaultView(s: SimRenderState): number[] {
  const season = SEASONS[s.season];
  const entities = buildEntities(s, season);
  const camera = new Camera(VIEW_W, VIEW_H);
  expect(fitTown(camera, entities, CLEAR)).toBe(true);
  const { commands } = computeVisibleFrame({
    cameraX: camera.state.x,
    cameraY: camera.state.y,
    zoom: camera.state.zoom,
    world: ww.currentWorld!,
    entities,
    seasonIndex: s.season,
    artReady: false,
    screenW: VIEW_W,
    screenH: VIEW_H,
    selected: null,
    renderTime: 0,
  });
  return commands
    .filter(
      (c) =>
        c.entityKind === 'animal' && c.x >= CLEAR.left && c.x <= CLEAR.right && c.y >= CLEAR.top && c.y <= CLEAR.bottom,
    )
    .map((c) => c.id! - ANIMAL_ENTITY_ID_OFFSET);
}

/** The town toY1M3 last ran, to tell it from one another test started. */
let y1m3Town: { seed: number; settlement: typeof ww.settlement } | null = null;

/** The live sim at Y1 M3 day 1, run from a fresh world, or as the test before
 *  left it when that one asked for the same town and ran no tick since. */
function toY1M3(seed: number): SimRenderState {
  const start = TICKS_PER_DAY * DAYS_PER_MONTH * 2;
  const kept =
    y1m3Town?.seed === seed && y1m3Town.settlement === ww.settlement && ww.settlement!.getTickCount() === start;
  if (!kept) {
    init(seed);
    for (let i = 0; i < start; i++) tick();
    y1m3Town = { seed, settlement: ww.settlement };
  }
  const s = renderState();
  expect([s.year, s.month]).toEqual([0, 2]);
  return s;
}

describe('renderState: animals in the default camera view', () => {
  // Seed 7's wild herds range 38+ tiles from the camp at Y1 M3: only the
  // settlers' own herd can be in view there. Last, so the next test keeps it.
  it.each([42, 3, 7])(
    'seed %i: at least 3 animals, the herd among them, drawn in the clear map at Y1 M3',
    (seed) => {
      const s = toY1M3(seed);
      const seen = animalsInDefaultView(s);
      expect(seen.length, seen.join(',')).toBeGreaterThanOrEqual(3);
      // The herd's pen lies in the clear map, not under the panels.
      const herd = s.animals.filter((a) => isLivestockId(a.id)).length;
      expect(seen.filter(isLivestockId).length, seen.join(',')).toBeGreaterThanOrEqual(Math.min(3, herd));
      expect(herd).toBeGreaterThanOrEqual(3);
    },
    60_000,
  );

  it("draws the settlers' herd as one animal per head, on clear land in a pen by the camp", () => {
    const s = toY1M3(7);
    const herd = new Map<string, number>();
    for (const p of ww.settlement!.getState().economy.pastures) {
      for (const [sp, n] of p.animals) herd.set(sp, (herd.get(sp) ?? 0) + n);
    }
    const total = [...herd.values()].reduce((a, b) => a + b, 0);
    expect(total).toBeGreaterThanOrEqual(3);
    const stock = s.animals.filter((a) => isLivestockId(a.id));
    expect(stock).toHaveLength(total);
    for (const [sp, n] of herd)
      expect(
        stock.filter((a) => a.species === sp),
        sp,
      ).toHaveLength(n);

    const settlement = ww.settlement!;
    const blocked = new Set<string>();
    for (const b of s.buildings) for (const f of b.footprint) blocked.add(`${b.x + f.dx},${b.y + f.dy}`);
    for (const t of settlement.getCampTiles()) blocked.add(`${t.x},${t.y}`);
    for (const f of s.fields) for (const t of f.tiles) blocked.add(`${t.x},${t.y}`);
    for (const r of s.roads ?? []) blocked.add(r);
    const camp = settlement.getCamp();
    for (const a of stock) {
      const tile = ww.currentWorld!.getTile(a.x, a.y)!;
      expect(tile.terrain, `${a.species} ${a.id}`).not.toBe('water');
      expect(tile.river || tile.lake).toBe(false);
      expect(blocked.has(`${a.x},${a.y}`), `${a.species} on ${a.x},${a.y}`).toBe(false);
      expect(Math.max(Math.abs(a.x - camp.x), Math.abs(a.y - camp.y))).toBeLessThanOrEqual(14);
    }
  }, 60_000);

  it('a herd animal can be inspected by its render id', () => {
    const s = toY1M3(42);
    const a = s.animals.find((x) => isLivestockId(x.id))!;
    const rec = animal(a.id);
    expect(rec).toMatchObject({ id: a.id, species: a.species, x: a.x, y: a.y, state: a.state, count: 1 });
    expect(animal(a.id + 9999)).toBeUndefined();
  }, 60_000);

  it('the herd walks and grazes by day, keeps its ids, and rests at night', () => {
    const before = toY1M3(42);
    const stockAt = (s: SimRenderState) => new Map(s.animals.filter((a) => isLivestockId(a.id)).map((a) => [a.id, a]));
    const first = stockAt(before);
    // Midday: some walk, some graze.
    while (ww.settlement!.getState().timeOfDay !== 12 * 60) tick();
    const states = new Set<string>();
    const moved = new Set<number>();
    let last = stockAt(renderState());
    for (let i = 0; i < 6 * 60; i++) {
      tick();
      const now = stockAt(renderState({ trees: false }));
      expect([...now.keys()]).toEqual([...first.keys()]);
      for (const [id, a] of now) {
        states.add(a.state);
        const b = last.get(id)!;
        // One tile at a time: a walk, never a jump.
        expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y), `${a.species} ${id}`).toBeLessThanOrEqual(1);
        if (a.x !== b.x || a.y !== b.y) {
          moved.add(id);
          expect(a.state).toBe('wander');
        }
      }
      last = now;
    }
    expect(states).toContain('wander');
    expect(states).toContain('feed');
    expect(moved.size).toBeGreaterThan(first.size / 2);
    // Deep night: the herd lies still.
    while (ww.settlement!.getState().timeOfDay !== 2 * 60) tick();
    const night = stockAt(renderState());
    for (let i = 0; i < 60; i++) tick();
    for (const [id, a] of stockAt(renderState())) {
      expect(a.state).toBe('rest');
      expect([a.x, a.y]).toEqual([night.get(id)!.x, night.get(id)!.y]);
    }
  }, 60_000);

  it('seed 42, days 2 to 4: the herd grazes out of its pen by day and is back in it, resting, every night', () => {
    init(42);
    const stock = () => renderState().animals.filter((a) => isLivestockId(a.id));
    let day = 0;
    let clock = ww.settlement!.getState().timeOfDay;
    /** The herd at `minute` of the `d`th day after the world starts. */
    const at = (d: number, minute: number) => {
      for (;;) {
        const now = ww.settlement!.getState().timeOfDay;
        if (now < clock) day += 1;
        clock = now;
        if (day === d && now === minute) return stock();
        expect(day).toBeLessThanOrEqual(d);
        tick();
      }
    };
    const noons: SimRenderState['animals'][] = [];
    const nights: SimRenderState['animals'][] = [];
    for (const d of [2, 3, 4]) {
      noons.push(at(d, 12 * 60));
      const lateEvening = at(d, 23 * 60);
      for (const a of lateEvening) expect(a.state, `day ${d} 23:00: ${a.species} ${a.id}`).toBe('rest');
      // Lies where it lay down until the small hours.
      const small = new Map(at(d + 1, 2 * 60).map((a) => [a.id, a]));
      for (const a of lateEvening) {
        expect(small.get(a.id)!.state).toBe('rest');
        expect([small.get(a.id)!.x, small.get(a.id)!.y], `day ${d} night: ${a.species} ${a.id}`).toEqual([a.x, a.y]);
      }
      nights.push(lateEvening);
    }
    // Every night's bed lies in the same pen-sized patch...
    const beds = nights.flat();
    expect(beds.length).toBeGreaterThanOrEqual(9);
    const minX = Math.min(...beds.map((a) => a.x));
    const minY = Math.min(...beds.map((a) => a.y));
    const maxX = Math.max(...beds.map((a) => a.x));
    const maxY = Math.max(...beds.map((a) => a.y));
    expect(maxX - minX).toBeLessThan(PEN_W);
    expect(maxY - minY).toBeLessThan(PEN_H);
    // ...and at noon every head is out of it, grazing on the pasture.
    for (const a of noons.flat()) {
      const inPen = a.x >= minX && a.x <= maxX && a.y >= minY && a.y <= maxY;
      expect(inPen, `noon: ${a.species} ${a.id} at ${a.x},${a.y}`).toBe(false);
    }
  }, 60_000);
});

describe('streamRenderState: trees once in full, then per-day diffs', () => {
  it('sends the full tree list first, nothing within a day, and a diff that keeps the client in sync', () => {
    init(42);
    const client = new Map<string, number>();
    const first = streamRenderState();
    expect(first.trees.full).toBe(true);
    applyTrees(client, first);

    tick();
    const sameDay = streamRenderState();
    expect(sameDay.trees.full).toBe(false);
    expect(sameDay.trees.tiles).toHaveLength(0);
    applyTrees(client, sameDay);

    // Run a game season (ticks are game minutes) so trees seed, grow and die.
    let changed = 0;
    for (let i = 0; i < 24 * 60 * 90; i++) {
      tick();
      if (i % 1440 === 0) {
        const s = streamRenderState();
        changed += s.trees.tiles.length;
        applyTrees(client, s);
      }
    }
    expect(changed).toBeGreaterThan(0);
    const last = streamRenderState();
    expect(last.trees.full).toBe(false);
    applyTrees(client, last);

    const expected = new Map(
      [...ecologyTrees()].map((e) => e.split('=') as [string, string]).map(([k, s]) => [k, Number(s)]),
    );
    expect(client.size).toBe(expected.size);
    expect(client).toEqual(expected);
    // A diff carries changed tiles only, far fewer than the full list.
    expect(last.trees.tiles.length).toBeLessThan(first.trees.tiles.length);
  }, 120_000);

  it('sends a full list again after a new world is initialised', () => {
    init(42);
    streamRenderState();
    init(7);
    expect(streamRenderState().trees.full).toBe(true);
  });
});

/** Ticks from tick 0 to the first tick of winter (month 9, season 3). */
const WINTER_START = TICKS_PER_DAY * DAYS_PER_MONTH * 9;

/** Restore the settlement with a patched state (clock, stocks, fields). */
function patch(fn: (s: WorldState) => WorldState): void {
  const settlement = ww.settlement!;
  settlement.setState(fn(settlement.getState()));
}

/** Jump the clock to the last tick before winter with `firewoodKg` in stock,
 *  so the next tick crosses into a winter day. */
function jumpToWinterEve(firewoodKg: number): void {
  patch((s) => withStock({ ...s, tickCount: WINTER_START - 1 }, 'firewood', firewoodKg));
}

function withStock(s: WorldState, id: string, qty: number): WorldState {
  const stocks = s.economy.stocks.filter(([k]) => k !== id);
  stocks.push([id, qty]);
  return { ...s, economy: { ...s.economy, stocks } };
}

/** Place a council project of `typeId` at the camp + offset; returns its tile. */
function place(typeId: string, dx: number, dy: number): { x: number; y: number } {
  const camp = ww.settlement!.getCamp();
  const site = { x: camp.x + dx, y: camp.y + dy };
  const ok = ww.settlement!.applyProject({
    decision: `build ${typeId}`,
    type: 'project',
    projectId: `build-${typeId}`,
    buildingTypeId: typeId,
    site,
    budgetSpent: 0,
    reasons: ['test'],
  });
  expect(ok).toBe(true);
  return site;
}

describe('renderState: hearths burn while firewood is consumed today', () => {
  it('in a natural first year: dark hearths before winter, lit standing houses on the first winter day', () => {
    init(42);
    const site = place('woodenHouse', 3, -3);
    // Autumn eve: no heating yet, so no hearth burns, finished or not.
    for (let i = 0; i < WINTER_START - TICKS_PER_DAY; i++) tick();
    const settlement = ww.settlement!;
    for (const b of renderState().buildings) expect(b.hearth, b.typeId).toBe(false);

    // Cross into the first winter day: each home burns its own firewood.
    for (let i = 0; i < 2 * TICKS_PER_DAY; i++) tick();
    for (const [id, qty] of buildingType('stoneHouse').materials) settlement.economy.putBack(id, qty); // the store pays for it
    const unbuilt = place('stoneHouse', -6, -2); // open ground: by now the town has built to the north
    tick();
    const winter = renderState();
    expect(winter.season).toBe(3);
    // A house still being built (or damaged), and workshops, have no lit hearth.
    const standing = winter.buildings.filter((b) => b.stage === 'active');
    expect(standing.some((b) => !b.typeId.endsWith('House'))).toBe(true);
    for (const b of standing) if (!b.typeId.endsWith('House')) expect(b.hearth, b.typeId).toBe(false);
    const site2 = winter.buildings.find((b) => b.x === unbuilt.x && b.y === unbuilt.y)!;
    expect(site2.stage).not.toBe('active');
    expect(site2.hearth).toBe(false);
    // The house placed in spring was built by the settlers and still stands
    // (condition decays per day, so a new house does not rot by winter): lit.
    const house = winter.buildings.find((b) => b.x === site.x && b.y === site.y)!;
    expect(house.stage).toBe('active');
    expect(house.hearth).toBe(true);
    for (const b of winter.buildings) expect(b.hearth, `${b.typeId} ${b.stage}`).toBe(settlement.hearthBurning(b.id));
    const live = settlement.agentView().world.getComponent(house.id, Building)!;
    live.state = 'damaged';
    expect(settlement.hearthBurning(house.id)).toBe(false);
    live.state = 'active';
    expect(settlement.hearthBurning(house.id)).toBe(true);
    // Today's wind (for smoke drift) is the sim's, and not calm by default.
    expect(winter.wind).toEqual(settlement.getWind());
    expect(Math.hypot(winter.wind.dx, winter.wind.dy)).toBeGreaterThan(0);
  }, 120_000);

  it('stays dark on a winter day with no firewood in stock', () => {
    // A house standing by day 4, before the town has a woodcutter to restock it,
    // its woodpile bare on the first winter day.
    const winterDay = (storeKg: number): SimRenderState['buildings'][number] => {
      init(42);
      const site = place('woodenHouse', 3, -3);
      for (let i = 0; i < 4 * TICKS_PER_DAY; i++) tick();
      expect(renderState().buildings.map((b) => b.typeId)).not.toContain('woodcutter');
      jumpToWinterEve(storeKg);
      patch((s) => ({ ...s, homeStocks: s.homeStocks!.map((h) => ({ ...h, firewoodKg: 0, lit: false })) }));
      tick();
      expect(renderState().season).toBe(3);
      const house = renderState().buildings.find((b) => b.x === site.x && b.y === site.y)!;
      expect(house.stage).toBe('active');
      return house;
    };
    const hearth = (id: number): boolean => renderState().buildings.find((b) => b.id === id)!.hearth;
    const bare = winterDay(0);
    expect(bare.hearth).toBe(false);
    for (let i = 0; i < 12 * 60; i++) tick();
    expect(hearth(bare.id)).toBe(false);
    // Same day with firewood in the town store: dark until a resident has
    // carried some home in the morning.
    const stocked = winterDay(500);
    expect(stocked.hearth).toBe(false);
    for (let i = 0; i < 12 * 60; i++) tick();
    expect(hearth(stocked.id)).toBe(true);
  }, 60_000);
});

describe('renderState: burning tiles from the disaster system', () => {
  it('has no fires in a fresh world, and the debug fire shows as burning world tiles', () => {
    init(42);
    expect(renderState().fires).toEqual([]);
    const lit = triggerDisaster('fire');
    expect(lit.x).not.toBeNull();
    const s = renderState();
    expect(s.fires).toContainEqual({ x: lit.x, y: lit.y });
    expect(s.fires.length).toBe(ww.settlement!.getState().disasters.burning.length);
    // The fire is in the town, near the camp.
    const camp = ww.settlement!.getCamp();
    for (const f of s.fires) {
      expect(Math.abs(f.x - camp.x)).toBeLessThanOrEqual(6);
      expect(Math.abs(f.y - camp.y)).toBeLessThanOrEqual(6);
    }
  });

  it('marks a building burning when fire is on one of its tiles', () => {
    init(42);
    const site = place('woodenHouse', -1, -1);
    const lit = triggerDisaster('fire');
    const s = renderState();
    const house = s.buildings.find((b) => b.x === site.x && b.y === site.y)!;
    const onHouse = house.footprint.some((f) => s.fires.some((t) => t.x === site.x + f.dx && t.y === site.y + f.dy));
    expect(onHouse, `fire at ${JSON.stringify(lit)}`).toBe(true);
    expect(house.burning).toBe(true);
    for (const b of s.buildings) {
      const hit = b.footprint.some((f) => s.fires.some((t) => t.x === b.x + f.dx && t.y === b.y + f.dy));
      expect(b.burning).toBe(hit);
    }
  });
});

describe('renderState: every economy field with its tiles, crop and growth stage', () => {
  it('sends each field with crop, growth stage and fallow flag, on its field building tiles', () => {
    init(42);
    // Restore the fields first: a restore drops construction sites.
    patch((s) => ({
      ...s,
      economy: {
        ...s.economy,
        fields: [
          { crop: 'grain', growth: 0.1, fertility: 0.8, plantedDay: null },
          { crop: null, growth: 0, fertility: 0.5, plantedDay: null },
          { crop: 'grain', growth: 0.9, fertility: 0.8, plantedDay: null },
        ],
      },
    }));
    const a = place('field', 4, 0);
    const b = place('field', 5, 0);
    const fields = renderState().fields;
    expect(fields).toHaveLength(3);
    expect(fields[0]).toMatchObject({ crop: 'grain', stage: 'sown', fallow: false, tiles: [a] });
    expect(fields[1]).toMatchObject({ crop: null, stage: 'fallow', fallow: true, tiles: [b] });
    // A third field with no field building yet has no tiles to draw on.
    expect(fields[2]).toMatchObject({ crop: 'grain', stage: 'ripe', fallow: false, tiles: [] });
  });

  it('maps growth to the stage names sown, sprouting, growing, ripe', () => {
    expect(cropStage('grain', 0)).toBe('sown');
    expect(cropStage('grain', 0.24)).toBe('sown');
    expect(cropStage('grain', 0.25)).toBe('sprouting');
    expect(cropStage('grain', 0.5)).toBe('growing');
    expect(cropStage('grain', 0.75)).toBe('ripe');
    expect(cropStage('grain', 1)).toBe('ripe');
    expect(cropStage(null, 0.6)).toBe('fallow');
  });

  it('has no fields in a fresh world (the economy starts without any)', () => {
    init(42);
    expect(renderState().fields).toEqual([]);
  });
});

describe('directionOf: 8-way facing from a world-tile step (0 = screen south, clockwise)', () => {
  it('maps each step to its screen direction and keeps the old facing when still', () => {
    expect(directionOf(1, 1, 5)).toBe(0); // screen down
    expect(directionOf(0, 1, 5)).toBe(1); // south-west
    expect(directionOf(-1, 1, 5)).toBe(2); // west
    expect(directionOf(-1, 0, 5)).toBe(3); // north-west
    expect(directionOf(-1, -1, 5)).toBe(4); // north
    expect(directionOf(0, -1, 5)).toBe(5); // north-east
    expect(directionOf(1, -1, 5)).toBe(6); // east
    expect(directionOf(1, 0, 5)).toBe(7); // south-east
    expect(directionOf(0, 0, 3)).toBe(3);
  });
});
