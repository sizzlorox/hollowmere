/**
 * Seen in the gate frames of Year 1 M7, 20:10-20:23: a fully dark town with
 * villagers still on 'Goal: work', hauling and standing at their work sites.
 * The night was 21:00-06:00 on every day of the year, while the renderer
 * darkened with the season's own sunset.
 *
 * Seed 42 on an autumn, a midwinter and a midsummer day: people work while it
 * is light, walk home at dusk, spend the evening indoors and then sleep.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import simData from '../../data/tuning.js';
import { fastForward, init, load, renderState, save } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';
import { dayHours } from '../../src/sim/climate.js';
import { Villager } from '../../src/sim/villager.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { isDrawn } from '../../src/renderer/game-id.js';
import { lightPhase } from '../../src/renderer/systems/lighting.js';

/** Fully dark (twilight is an hour), the last worker gone and home again. */
const AFTER_DUSK = 80;
/** Looks at the dark evening, in minutes from AFTER_DUSK: neighbours who set out
 *  for the well together are back within the hour, so a few looks can catch
 *  half of a small town out on an evening it spends indoors. */
const DARK_LOOKS = [0, 10, 20, 30, 40, 50, 60, 70, 80];

/** What the living are doing at `minute` of `day`. */
function look(day: number, minute: number) {
  fastForward(day * TICKS_PER_DAY + minute);
  const s = ww.settlement!;
  const { world, entityOf } = s.agentView();
  const people = s.getVillagers().filter((v) => !v.dead);
  const goal = (id: string): number => people.filter((v) => v.currentGoalId === id).length;
  const rs = renderState({ trees: false });
  const spots = new Set(s.getCampLayout()!.spots.map((p) => `${p.x},${p.y}`));
  /** Has a house of its own that stands: it sleeps there, not at the camp. */
  const housed = (id: number): boolean => {
    const v = world.getComponent(entityOf(id)!, Villager)!;
    return v.home !== null && v.home >= simData.settlement.startingHouses && !spots.has(`${v.homeTile}`);
  };
  const drawn = buildEntities(rs, 'Summer', []).filter((e) => e.kind === 'villager' && isDrawn(e));
  return {
    living: people.length,
    workers: people.filter((v) => world.getComponent(v.entity, Villager)!.workplace !== null).length,
    working: goal('work'),
    evening: goal('evening'),
    asleep: people.filter((v) => v.asleep).length,
    housed: rs.villagers.filter((v) => !v.dead && housed(v.id)).length,
    housedDrawn: drawn.filter((e) => housed(e.id)).length,
    light: lightPhase(rs.timeOfDay, rs.climate),
  };
}
type Look = ReturnType<typeof look>;

describe('the town keeps the hours of daylight (seed 42)', () => {
  /** The month of the gate frames, midwinter, and the next midsummer. */
  const days = [185, 270, 360 + 90].map((day) => ({ day, ...dayHours(day % 360) }));
  const seen = new Map<number, Record<'noon' | 'bed' | 'morning', Look> & { dark: Look[] }>();
  const total = (looks: Look[], of: (look: Look) => number): number => looks.reduce((sum, look) => sum + of(look), 0);

  beforeAll(() => {
    init(42);
    for (const { day, dawn, dusk, bedtime } of days) {
      const noon = look(day, 11 * 60);
      const dark = DARK_LOOKS.map((later) => look(day, dusk + AFTER_DUSK + later));
      const bed = look(day, bedtime + 90);
      const morning = look(day + 1, dawn + 45);
      seen.set(day, { noon, dark, bed, morning });
    }
  }, 240_000);

  it.each(days)('day $day: most workers work by daylight', ({ day }) => {
    const { noon } = seen.get(day)!;
    expect(noon.light).toBe('day');
    expect(noon.workers).toBeGreaterThanOrEqual(6);
    expect(noon.working).toBeGreaterThanOrEqual(noon.workers / 2);
  });

  it.each(days)('day $day: once it is dark nobody is at work and the housed are indoors', ({ day }) => {
    const { dark, noon } = seen.get(day)!;
    expect(new Set(dark.map((d) => d.light))).toEqual(new Set(['night']));
    expect(dark.map((d) => d.working)).toEqual(DARK_LOOKS.map(() => 0));
    expect(total(dark, (d) => d.evening + d.asleep)).toBeGreaterThanOrEqual(total(dark, (d) => d.living) * 0.75);
    expect(noon.housedDrawn).toBeGreaterThan(0);
    expect(Math.min(...dark.map((d) => d.housed))).toBeGreaterThan(0);
    expect(total(dark, (d) => d.housedDrawn)).toBeLessThanOrEqual(total(dark, (d) => d.housed) * 0.25);
  });

  it.each(days)('day $day: the town sleeps after bedtime and is up again at first light', ({ day }) => {
    const { bed, morning } = seen.get(day)!;
    expect(bed.asleep).toBeGreaterThanOrEqual(bed.living * 0.75);
    expect(morning.asleep).toBe(0);
    expect(morning.working).toBeGreaterThanOrEqual(morning.workers / 2);
  });

  it('a town saved in the middle of knocking off goes home as the run it was saved from', async () => {
    const day = 460;
    const { dusk } = dayHours(day % 360);
    const goals = (): string =>
      JSON.stringify(
        ww
          .settlement!.getVillagers()
          .map((v) => [ww.settlement!.agentView().genealogyOf(v.entity), v.currentGoalId])
          .sort((a, b) => Number(a[0]) - Number(b[0])),
      );
    const every5 = (): string[] =>
      [10, 15, 20, 25, 30, 40].map((m) => {
        fastForward(day * TICKS_PER_DAY + dusk + m);
        return goals();
      });
    fastForward(day * TICKS_PER_DAY + dusk + 8);
    const bytes = await save();
    const continued = every5();
    expect(new Set(continued).size).toBeGreaterThan(1); // they do not all leave at once
    await load(bytes);
    expect(every5()).toEqual(continued);
  }, 120_000);
});
