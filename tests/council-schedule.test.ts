/**
 * The council is asked whether it meets once on each tick of its schedule, in
 * the running game and in the balance harness alike: on a new town's first
 * tick, then as each day turns. A month turns with a day, and used to ask twice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as meeting from '../src/sim/council-meeting.js';
import { runBalance } from '../src/sim/balance.js';
import { DAYS_PER_MONTH, TICKS_PER_DAY } from '../src/sim/config.js';
import { init, load, save, tick } from '../src/worker/index.js';

const asked = vi.hoisted(() => [] as number[]);

vi.mock('../src/sim/council-meeting.js', async (original) => {
  const real = await original<typeof meeting>();
  const holdCouncil: typeof real.holdCouncil = (council, town, world) => {
    asked.push(town.getTickCount());
    return real.holdCouncil(council, town, world);
  };
  return { ...real, holdCouncil };
});

const DAYS = 2 * DAYS_PER_MONTH;
const SCHEDULE = [1, ...Array.from({ length: DAYS }, (_, day) => (day + 1) * TICKS_PER_DAY)];

const run = (ticks: number): void => {
  for (let i = 0; i < ticks; i++) tick();
};

beforeEach(() => {
  asked.length = 0;
});

describe('the council schedule', () => {
  it('asks once per scheduled tick in the running game, month boundaries included', () => {
    init(42);
    run(DAYS * TICKS_PER_DAY);
    expect(asked).toEqual(SCHEDULE);
  }, 60_000);

  it('is the same in the balance harness', () => {
    runBalance({ seeds: [42], years: 1 });
    expect(asked.filter((t) => t <= DAYS * TICKS_PER_DAY)).toEqual(SCHEDULE);
  }, 60_000);

  it('goes on after a load without asking again for the tick the save was taken on', async () => {
    init(42);
    run(DAYS_PER_MONTH * TICKS_PER_DAY);
    await load(await save());
    asked.length = 0;
    run(TICKS_PER_DAY);
    expect(asked).toEqual([(DAYS_PER_MONTH + 1) * TICKS_PER_DAY]);
  }, 60_000);

  it('still opens a town saved before its first tick', async () => {
    init(42);
    await load(await save());
    run(2);
    expect(asked).toEqual([1]);
  });
});
