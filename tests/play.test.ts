/** scripts/play.mjs: how the check-* scripts play the game from one moment to the next. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs script, no types
import { playOn, playTo, playUntil, settled } from '../scripts/play.mjs';

/** A page with a game on it: it runs to the tick asked for once a speed is
 *  pressed, and is paused there. */
function gamePage(tick: number) {
  const game = { tick, pressed: [] as string[], stops: [] as number[] };
  let run = (): void => {};
  vi.stubGlobal('window', {
    Hollowmere: {
      status: () => ({ tickCount: game.tick }),
      pauseAt: (to: number) => {
        game.stops.push(to);
        if (to < game.tick) return Promise.reject(new RangeError(`tick ${to} has gone by`));
        if (to === game.tick) return Promise.resolve(to);
        return new Promise<number>((ok) => (run = () => ok((game.tick = to))));
      },
    },
  });
  vi.stubGlobal('document', {
    querySelector: (selector: string) => ({
      click: () => {
        game.pressed.push(selector);
        run();
      },
    }),
  });
  const page = { evaluate: async (fn: (arg: unknown) => unknown, arg: unknown) => fn(arg) };
  return { game, page };
}

describe('playing a page', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('plays to a tick at the speed asked for and says where the town stands', async () => {
    const { game, page } = gamePage(960);
    expect(await playTo(page, 3, 990)).toBe(990);
    expect(game.pressed).toEqual(['button[data-speed="3"]']);
  });

  it('plays on from where the town is', async () => {
    const { page } = gamePage(960);
    expect(await playOn(page, 1, 12)).toBe(972);
  });

  it('settles on the moment the town is paused at, pressing no speed', async () => {
    const { game, page } = gamePage(960);
    expect(await settled(page)).toBe(960);
    expect(game.pressed).toEqual([]);
  });

  it('stops at the first look that is wanted, a quarter of a second of play apart', async () => {
    const { game, page } = gamePage(100);
    const seen = await playUntil(
      page,
      3,
      async () => ({ tick: game.tick }),
      (now: { tick: number }) => now.tick >= 107,
      'tick 107',
      1000,
    );
    expect(seen).toEqual({ tick: 109 });
    expect(game.stops).toEqual([103, 106, 109]);
  });

  it('plays no further when the page shows what is wanted already', async () => {
    const { game, page } = gamePage(100);
    await playUntil(
      page,
      1,
      async () => 'fishing',
      (now: string) => now === 'fishing',
      'a fisher',
      1000,
    );
    expect(game.stops).toEqual([]);
  });

  it('gives up in time, and says what it waited for and what it saw last', async () => {
    const { game, page } = gamePage(100);
    const look = async () => {
      vi.advanceTimersByTime(400);
      return `idle at ${game.tick}`;
    };
    await expect(playUntil(page, 1, look, () => false, 'a fisher', 1000)).rejects.toThrow(
      'a fisher never showed; the page shows: "idle at 102"',
    );
  });

  it('passes on why the game could not stop there', async () => {
    const { page } = gamePage(100);
    await expect(playTo(page, 1, 99)).rejects.toThrow('gone by');
  });
});
