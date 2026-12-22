/**
 * The HUD's building count against what the renderer draws. The Y1 M1
 * opening frame (app-b1.png) said "2 buildings" while it drew 3 tents, a
 * stockpile yard and the council's first two sites: the HUD counted only the
 * council's sites and left the camp out. The brief lists tents (housing) and
 * the stockpile yard (storage) as buildings, so every structure the renderer
 * draws as a building entity counts once, and the sites still going up are
 * named apart.
 */
import { describe, expect, it } from 'vitest';
import { init, tick } from '../../src/worker/lifecycle.js';
import { renderState, type SimRenderState } from '../../src/worker/render-state.js';
import { buildEntities } from '../../src/renderer/sim-feed.js';
import { hudStatus } from '../../src/renderer/hud.js';
import { openingTick } from '../../src/sim/clock.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

/** Building entities the renderer draws: all of them, sites (unbuilt stages,
 *  as sim-feed maps them), and the camp's tents and stockpile yard. */
function drawn(s: SimRenderState): { total: number; sites: number; tents: number; yards: number } {
  const out = { total: 0, sites: 0, tents: 0, yards: 0 };
  for (const e of buildEntities(s, 'spring')) {
    if (e.kind !== 'building') continue;
    out.total++;
    if (e.buildingType === 'tent') out.tents++;
    else if (e.buildingType === 'stockpileYard') out.yards++;
    else if (['planned', 'cleared', 'materials', 'under-construction'].includes(e.stage ?? '')) out.sites++;
  }
  return out;
}

/** The counts the HUD line reports (sites 0 when it names none). */
function reported(line: string): { total: number; sites: number } {
  return {
    total: Number(/(\d+) buildings?\b/.exec(line)?.[1] ?? -1),
    sites: Number(/\((\d+) sites?\)/.exec(line)?.[1] ?? 0),
  };
}

describe('HUD building count matches the drawn structures, seed 42', () => {
  it('at tick 0: the camp\'s 3 tents and stockpile yard are 4 buildings', () => {
    init(42);
    const s = renderState();
    expect(s.tickCount).toBe(0);
    const d = drawn(s);
    expect(d).toEqual({ total: 4, sites: 0, tents: 3, yards: 1 });
    const line = hudStatus(s, 0);
    expect(reported(line)).toEqual({ total: d.total, sites: d.sites });
    expect(line).toContain(' · 4 buildings · ');
  });

  it('at the Y1 M1 opening tick: camp plus the council\'s first sites, named as sites', () => {
    init(42);
    while (tick() < openingTick(TICKS_PER_DAY));
    const s = renderState();
    expect(s.tickCount).toBe(openingTick(TICKS_PER_DAY));
    const d = drawn(s);
    expect(d.tents).toBe(3);
    expect(d.yards).toBe(1);
    expect(d.sites).toBeGreaterThan(0);
    const line = hudStatus(s, 13503);
    expect(reported(line)).toEqual({ total: d.total, sites: d.sites });
    expect(line).toContain(`${d.total} buildings (${d.sites} site${d.sites === 1 ? '' : 's'})`);
  });

  it('keeps agreeing once the first council buildings stand', () => {
    init(42);
    let s = renderState();
    const standing = (r: SimRenderState) => drawn(r).total - drawn(r).sites - drawn(r).tents - drawn(r).yards;
    for (let day = 0; day < 60 && standing(s) === 0; day++) {
      for (let t = 0; t < TICKS_PER_DAY; t++) tick();
      s = renderState();
    }
    expect(standing(s)).toBeGreaterThan(0);
    const d = drawn(s);
    expect(reported(hudStatus(s, 13503))).toEqual({ total: d.total, sites: d.sites });
  });
});
