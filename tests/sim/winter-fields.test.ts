/**
 * Seen at seed 42 day 1010 09:00 (-6 C, snow): 15 of the town's 21 workers
 * held a job on a snowed-over field and hoed it all day, while workshops stood
 * empty, and farmers set off for the yard with grain no field had grown.
 *
 * BRIEF: "workers fall back to hauling when their own job has nothing to do".
 * A field offers work only while there is something to sow, grow or cut; its
 * farmers take another posted job or, with none, haul as labourers; and what
 * anyone has on its back is on its way somewhere.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Building } from '../../src/sim/building.js';
import type { Entity } from '../../src/sim/ecs.js';
import { fieldNeedsHands } from '../../src/sim/economy.js';
import { Position } from '../../src/sim/position.js';
import { Villager } from '../../src/sim/villager.js';
import { fastForward, init, tick } from '../../src/worker/index.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import { ww } from '../../src/worker/state.js';

const [SPRING, SUMMER, AUTUMN, WINTER] = [0, 1, 2, 3];

describe('a field wants hands only while it has a task', () => {
  const field = { crop: 'grain', growth: 0, plantedDay: null };
  const sown = { ...field, growth: 0.5, plantedDay: 70 };

  it('is readied in spring, tended while it grows and cut in autumn', () => {
    expect(fieldNeedsHands(field, SPRING)).toBe(true);
    expect(fieldNeedsHands(sown, SPRING)).toBe(true);
    expect(fieldNeedsHands(sown, SUMMER)).toBe(true);
    expect(fieldNeedsHands(sown, AUTUMN)).toBe(true);
  });

  it('is left alone once cut, while fallow, and all winter whatever stands on it', () => {
    expect(fieldNeedsHands(field, AUTUMN)).toBe(false);
    expect(fieldNeedsHands(field, WINTER)).toBe(false);
    expect(fieldNeedsHands(sown, WINTER)).toBe(false);
    for (const season of [SPRING, SUMMER, AUTUMN, WINTER])
      expect(fieldNeedsHands({ ...field, crop: null }, season)).toBe(false);
  });
});

describe('seed 42, a summer morning on which every crop is lost', () => {
  /** Y1 M6: the crop stands and every field has its farmer. */
  const DAY = 160;
  const SOON = 10;

  it('its farmers set off for their next job at the next job round', () => {
    init(42);
    fastForward(DAY * TICKS_PER_DAY + 10 * 60 + 58);
    const town = ww.settlement!;
    const { world, economy } = town;
    const isField = (entity: Entity): boolean => world.getComponent(entity, Building)?.typeId === 'field';
    const farmers = [...town.jobs].filter(([, job]) => isField(job.workplace)).map(([entity]) => entity);
    expect(farmers.length).toBeGreaterThan(0);

    const state = economy.getState();
    economy.setState({
      ...state,
      fields: state.fields.map((f) => ({ ...f, crop: null, growth: 0, plantedDay: null })),
    });
    for (let t = 0; t < 2; t++) tick();
    const tileOf = (entity: Entity): string => JSON.stringify(world.getComponent(entity, Position));
    const from = new Map(farmers.map((entity) => [entity, tileOf(entity)]));
    for (const entity of farmers) {
      expect(town.jobs.has(entity)).toBe(true);
      expect(isField(town.jobs.get(entity)!.workplace)).toBe(false);
    }
    const stillThere = new Set(farmers);
    for (let t = 0; t < SOON; t++) {
      tick();
      for (const entity of stillThere) if (tileOf(entity) !== from.get(entity)) stillThere.delete(entity);
    }
    expect([...stillThere]).toEqual([]);
  }, 120_000);
});

describe('seed 42, two days in the second winter', () => {
  /** Y2 M11, deep in the snow, with fields, workshops and no camp chores. */
  const FIRST_DAY = 655;
  const DAYS = 2;
  const HOUR = 60;
  let fieldPlots: { activity: string | undefined; workers: number }[] = [];
  const onFields: string[] = [];
  /** Longest anyone stood still with the same load on its back, in minutes. */
  let longestHeld = { minutes: 0, who: '' };
  let loadsCarried = 0;
  let jobsHeld = 0;

  beforeAll(() => {
    init(42);
    fastForward(FIRST_DAY * TICKS_PER_DAY + 9 * HOUR);
    const town = ww.settlement!;
    const { world } = town;
    fieldPlots = town.getBuildingSites().flatMap((site, id) => {
      const agent = site.typeId === 'field' && site.state === 'active' ? buildingAgent(id) : null;
      return agent ? [{ activity: agent.activity, workers: agent.workers.length }] : [];
    });
    const held = new Map<Entity, { at: string; minutes: number }>();
    for (let t = 0; t < DAYS * TICKS_PER_DAY; t++) {
      tick();
      for (const [entity, { workplace }] of town.jobs) {
        jobsHeld++;
        const b = world.getComponent(workplace, Building);
        if (b?.typeId === 'field' && !b.wantsBuilder()) onFields.push(`minute ${t}: villager ${entity}`);
      }
      for (const [entity, v, pos] of world.query(Villager, Position)) {
        if (v.dead || v.inventory.length === 0) {
          held.delete(entity);
          continue;
        }
        const at = `${pos.x},${pos.y} ${v.inventory.map((i) => i.type).join()}`;
        const before = held.get(entity);
        if (before === undefined) loadsCarried++;
        const minutes = before?.at === at ? before.minutes + 1 : 0;
        held.set(entity, { at, minutes });
        if (minutes > longestHeld.minutes) longestHeld = { minutes, who: `villager ${entity} at ${at}` };
      }
    }
  }, 300_000);

  it('the town has standing fields and people at work (not vacuous)', () => {
    expect(fieldPlots.length).toBeGreaterThanOrEqual(2);
    expect(jobsHeld).toBeGreaterThan(0);
    expect(loadsCarried).toBeGreaterThan(10);
  });

  it('nobody has work on a field', () => {
    expect(onFields.slice(0, 5)).toEqual([]);
  });

  it('the inspector says why the field stands empty', () => {
    for (const plot of fieldPlots) expect(plot).toEqual({ activity: 'bare until the spring sowing', workers: 0 });
  });

  it('every load is carried off: nobody stands holding one for an hour', () => {
    expect(longestHeld.minutes, longestHeld.who).toBeLessThan(HOUR);
  });
});
