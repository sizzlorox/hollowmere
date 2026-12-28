/**
 * Seen in app-follow-selected-t30s.png (Y1 M7, 04:50): the followed villager's
 * goal was 'sleep', plan 'sleep at home', yet seven villagers stood upright in
 * a group in the open beside the houses. A villager's home tile is a tile
 * beside its house (or its camp spot by the tents: jobs.ts assignHomeTiles),
 * so 'sleep at home' was drawn as someone standing idle in the street.
 *
 * Sleeping must read as sleeping: a villager asleep at home is indoors, and
 * the renderer does not draw it standing outside. Seed 42, sampled at 03:00
 * on several nights across the first months.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { renderState } from '../../src/worker/render-state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { Villager } from '../../src/sim/villager.js';
import { Position } from '../../src/sim/position.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { computeVisibleFrame } from '../../src/renderer/frame.js';
import type { SimRenderState } from '../../src/worker/render-state.js';

const SEED = 42;
const THREE_AM = 3 * 60;
/** Nights sampled: days after the start (early camp, then the first houses). */
const NIGHTS = [3, 20, 45, 90, 150, 200];

interface Night {
  day: number;
  state: SimRenderState;
  /** Living villagers by render id: asleep flag, on its home tile, render action. */
  villagers: Array<{ id: number; asleep: boolean; atHome: boolean; action: string; goal: string | null }>;
}

const nights: Night[] = [];

/** Tick until the clock reads 03:00 on day `day` (days since tick 0). */
function runTo(day: number): void {
  const target = day * TICKS_PER_DAY + THREE_AM;
  while (ww.settlement!.getTickCount() < target) tick();
}

function sample(day: number): Night {
  const settlement = ww.settlement!;
  const view = settlement.agentView();
  const state = renderState();
  const byEntity = new Map(settlement.getVillagers().map((v) => [v.entity, v] as const));
  const villagers: Night['villagers'] = [];
  for (const rv of state.villagers) {
    if (rv.dead) continue;
    const entity = [...byEntity.keys()].find((e) => (view.genealogyOf(e) ?? -1 - e) === rv.id)!;
    const v = view.world.getComponent(entity, Villager)!;
    const pos = view.world.getComponent(entity, Position)!;
    villagers.push({
      id: rv.id,
      asleep: rv.asleep === true,
      atHome: pos.x === v.homeTile[0] && pos.y === v.homeTile[1],
      action: rv.action,
      goal: byEntity.get(entity)!.currentGoalId,
    });
  }
  return { day, state, villagers };
}

describe('sleeping villagers are indoors at night, not standing in the street', () => {
  beforeAll(() => {
    init(SEED);
    for (const day of NIGHTS) {
      runTo(day);
      expect(ww.settlement!.getState().tickCount % TICKS_PER_DAY).toBe(THREE_AM);
      nights.push(sample(day));
    }
  }, 240_000);

  it('flags every villager sleeping at home as asleep in the render state, and no one else', () => {
    for (const n of nights) {
      for (const v of n.villagers) {
        const sleepingAtHome = v.goal === 'sleep' && v.atHome;
        expect({ day: n.day, id: v.id, asleep: v.asleep }).toEqual({ day: n.day, id: v.id, asleep: sleepingAtHome });
        // 'sleep at home' is only ever drawn for a villager on its home tile.
        if (v.action === 'sleep at home')
          expect({ day: n.day, id: v.id, atHome: v.atHome }).toEqual({ day: n.day, id: v.id, atHome: true });
      }
    }
  });

  it('has most of the town asleep at 03:00 (the check is not vacuous)', () => {
    for (const n of nights) {
      const asleep = n.villagers.filter((v) => v.asleep).length;
      expect(asleep, `day ${n.day}: ${asleep} of ${n.villagers.length} asleep`).toBeGreaterThanOrEqual(
        Math.ceil(n.villagers.length * 0.75),
      );
    }
  });

  it('draws no sleeping villager: at 03:00 only the few still awake are on screen', () => {
    const world = ww.currentWorld!;
    for (const n of nights) {
      const entities = buildEntities(n.state, 'Summer');
      const drawnVillagers = (): number[] => {
        const villagers = entities.filter((e) => e.kind === 'villager');
        const cx = villagers.reduce((s, e) => s + e.tx, 0) / villagers.length;
        const cy = villagers.reduce((s, e) => s + e.ty, 0) / villagers.length;
        return computeVisibleFrame({
          cameraX: cx,
          cameraY: cy,
          zoom: 1,
          world,
          entities,
          seasonIndex: 1,
          artReady: false,
          screenW: 4000,
          screenH: 3000,
          selected: null,
          renderTime: 0,
        })
          .commands.filter((c) => c.entityKind === 'villager')
          .map((c) => c.id!);
      };
      const drawn = new Set(drawnVillagers());
      const awake = new Set(n.villagers.filter((v) => !v.asleep).map((v) => v.id));
      // Every living villager is in the entity list (follow and inspect find
      // sleepers), but only the awake ones are drawn.
      expect(entities.filter((e) => e.kind === 'villager')).toHaveLength(n.villagers.length);
      expect({ day: n.day, drawn: [...drawn].sort() }).toEqual({ day: n.day, drawn: [...awake].sort() });
      // Control: the same villager, woken, is drawn on its tile.
      const sleeper = entities.find((e) => e.kind === 'villager' && e.asleep === true);
      expect(sleeper, `day ${n.day}: someone is asleep`).toBeDefined();
      sleeper!.asleep = false;
      expect(drawnVillagers()).toContain(sleeper!.id);
    }
  });
});
