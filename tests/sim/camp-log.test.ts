/**
 * The founders' tents are buildings (brief: housing), so the HUD's count falls
 * when they are struck. On seed 42 it went from 6 to 4 on day 1 with nothing in
 * the Chronicle to say why.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { hudStatus } from '../../src/renderer/hud.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { campNews } from '../../src/sim/camp-news.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import type { CouncilDecision } from '../../src/sim/council.js';
import { applyProject } from '../../src/sim/town-projects.js';
import { Settlement, type WorldState } from '../../src/sim/settlement.js';
import { init, load, save, tick, townEvents } from '../../src/worker/index.js';
import { renderState } from '../../src/worker/render-state.js';
import { ww } from '../../src/worker/state.js';

/** Each building drawn, by name, and the count the HUD gives for them. */
function seen(): { named: string[]; hud: string } {
  const s = renderState({ trees: false });
  const named = buildEntities(s, 'spring').flatMap((e) => (e.kind === 'building' ? [e.buildingType ?? '?'] : []));
  return { named: named.sort(), hud: /\d+ buildings?( \(\d+ sites?\))?/.exec(hudStatus(s, 0))?.[0] ?? '' };
}
const campEvents = () => townEvents().filter((e) => e.kind === 'camp');

describe('seed 42 on day 1', () => {
  const changes: Array<ReturnType<typeof seen> & { tick: number }> = [];
  let tentsAtStart: Array<{ x: number; y: number }>;

  beforeAll(() => {
    init(42);
    tentsAtStart = renderState({ trees: false }).camp!.tents;
    for (let t = 0; t < TICKS_PER_DAY; t++) {
      const now = seen();
      if (changes.at(-1)?.named.join() !== now.named.join())
        changes.push({ ...now, tick: ww.settlement!.getTickCount() });
      tick();
    }
  });

  it('counts the camp, then the first two sites, then one tent and the yard beside the two finished buildings', () => {
    expect(changes.map((c) => c.named)).toEqual([
      ['stockpileYard', 'tent', 'tent', 'tent'],
      ['hunterLodge', 'stockpileYard', 'tent', 'tent', 'tent', 'woodenHouse'],
      ['hunterLodge', 'stockpileYard', 'tent', 'woodenHouse'],
    ]);
    expect(changes.map((c) => c.hud)).toEqual(['4 buildings', '6 buildings (2 sites)', '4 buildings']);
  });

  it('has the Chronicle say why two are gone, at the moment they go and at a tent that went', () => {
    const [struck, ...more] = campEvents();
    expect(more).toEqual([]);
    expect(struck).toMatchObject({
      tick: changes[2].tick,
      text: '2 tents are struck: 4 people move into a house, 1 into another tent',
    });
    const left = renderState({ trees: false }).camp!.tents;
    const gone = tentsAtStart.filter((t) => !left.some((l) => l.x === t.x && l.y === t.y));
    expect(gone).toHaveLength(2);
    expect(gone).toContainEqual({ x: struck.x, y: struck.y });
  });

  it('still says so after a save and a load', async () => {
    const before = campEvents();
    const file = await save();
    init(7);
    expect(campEvents()).toEqual([]);
    await load(file);
    expect(campEvents()).toEqual(before);
  });
});

describe('the camp log of a town', () => {
  it('accounts for every tent that comes or goes over half a year', () => {
    init(42);
    const town = ww.settlement!;
    let tents = town.getCampLayout()!.tents.length;
    let logged = 0;
    const silent: string[] = [];
    const phantom: string[] = [];
    let changes = 0;
    for (let t = 0; t < 180 * TICKS_PER_DAY; t++) {
      tick();
      const now = town.getCampLayout()!.tents.length;
      const { length } = town.campLog;
      if (now !== tents && length === logged) silent.push(`tick ${t}: ${tents} to ${now} tents`);
      if (now === tents && length !== logged) phantom.push(`tick ${t}: ${town.campLog.at(-1)!.text}`);
      if (now !== tents) changes++;
      tents = now;
      logged = length;
    }
    expect({ silent, phantom }).toEqual({ silent: [], phantom: [] });
    expect(changes).toBeGreaterThan(2);
    expect(town.campLog.some((n) => / pitched: /.test(n.text))).toBe(true);
  }, 120_000);

  it('says why a tent goes when a family returns to its house rebuilt in stone', () => {
    init(42);
    const town = ww.settlement!;
    for (let t = 0; t < 30 * TICKS_PER_DAY; t++) tick();
    town.economy.putBack('stone', 500);
    town.economy.putBack('planks', 500);
    const tents = () => town.getCampLayout()!.tents.length;
    const before = tents();
    const house = town.state.buildings.find((b) => b.typeId === 'woodenHouse')!;
    let { length } = town.campLog;
    let now = before;
    expect(
      applyProject(town, { projectId: 'rebuild-stoneHouse', site: { x: house.x, y: house.y } } as CouncilDecision),
    ).toBe(true);
    const silent: string[] = [];
    let struck = false;
    for (let t = 0; t < 5 * TICKS_PER_DAY; t++) {
      if (tents() !== now && town.campLog.length === length) silent.push(`tick ${t}: ${now} to ${tents()} tents`);
      struck ||= tents() < now;
      now = tents();
      ({ length } = town.campLog);
      tick();
    }
    expect(silent).toEqual([]);
    expect(struck).toBe(true);
  }, 120_000);

  it('starts empty from a save made before there was one, and refuses a malformed one', () => {
    const town = new Settlement(7);
    town.tick();
    const { campLog: _, ...old } = town.getState() as WorldState & { campLog?: unknown };
    const loaded = new Settlement(7);
    loaded.setState(old as WorldState);
    loaded.tick();
    expect(loaded.campLog).toEqual([]);
    for (const campLog of [null, {}, [{ tick: 1, text: 'x', x: 0 }], [{ tick: -1.5, text: 'x', x: 0, y: 0 }]]) {
      expect(() => loaded.setState({ ...old, campLog } as unknown as WorldState)).toThrow(RangeError);
    }
  });
});

describe('campNews', () => {
  const at = (from: number | null, to: number | null, dead = false) => ({ from, to, dead });
  const texts = (...moves: ReturnType<typeof at>[]) => campNews(moves, 3).map((n) => `${n.tent}: ${n.text}`);

  it('says nothing while the same tents are lived in', () => {
    expect(texts(at(0, 0), at(1, 1), at(0, 1), at(3, 4))).toEqual([]);
  });

  it('tells a move into a house from a death and from a move to another tent', () => {
    expect(texts(at(1, 3))).toEqual(['1: A tent is struck: 1 person moves into a house']);
    expect(texts(at(0, 0), at(2, 0))).toEqual(['2: A tent is struck: 1 person moves into another tent']);
    expect(texts(at(2, null, true))).toEqual(['2: A tent is struck: 1 person has died']);
    expect(texts(at(1, 3), at(1, 4), at(2, null, true), at(2, null, true))).toEqual([
      '1: 2 tents are struck: 2 people move into houses, 2 have died',
    ]);
  });

  it('says who a tent is pitched for', () => {
    expect(texts(at(3, 3), at(null, 0), at(3, 0))).toEqual(['0: A tent is pitched: no house has room for 2 people']);
    expect(texts(at(null, 1), at(null, 2))).toEqual(['1: 2 tents are pitched: no house has room for 2 people']);
  });
});
