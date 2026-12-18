/**
 * The app-day495-work-running frames (wololo.config.json: seed 42, day 495
 * 10:00, Y2 M5, summer) showed every town field as bare soil: the fields had
 * ripened in early summer and been resown the same day, so the render state
 * sent stage 'sown' (drawn as bare planted soil) all summer.
 *
 * In that frame every sown field sends a crop that is up: 'sprouting' or
 * 'growing' (crop/<crop>/<stage> sprites), and the town has fields.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { init, fastForward } from '../../src/worker/index.js';
import { renderState, type RenderField } from '../../src/worker/render-state.js';
import { TICKS_PER_DAY } from '../../src/sim/config.js';

const SEED = 42;
/** The watched step's date and the 30 s at 3x it runs for (5400 game minutes). */
const START_TICK = 495 * TICKS_PER_DAY + 10 * 60;
const WINDOW_TICKS = 30 * 3 * 60;
/** Y1 M11 (winter, day 300): the fields ordered in Y1 wait for spring sowing. */
const WINTER_TICK = 300 * TICKS_PER_DAY + 12 * 60;

describe(`seed ${SEED}, day 495 (Y2 M5, summer): the town fields show growing crops`, () => {
  let atStart: RenderField[] = [];
  let atEnd: RenderField[] = [];
  let winter: RenderField[] = [];

  beforeAll(() => {
    init(SEED);
    fastForward(WINTER_TICK);
    winter = renderState().fields;
    fastForward(START_TICK);
    atStart = renderState().fields;
    fastForward(START_TICK + WINDOW_TICKS);
    atEnd = renderState().fields;
  }, 300_000);

  it('the town has sown fields on the map', () => {
    const sown = atStart.filter((f) => !f.fallow && f.tiles.length > 0);
    expect(sown.length).toBeGreaterThan(0);
  });

  it('every sown field is sprouting or growing through the watched window', () => {
    for (const fields of [atStart, atEnd]) {
      const stages = fields.filter((f) => !f.fallow).map((f) => f.stage);
      expect(stages.length).toBeGreaterThan(0);
      for (const s of stages) expect(['sprouting', 'growing']).toContain(s);
    }
  });

  it('a field not yet sown is sent as bare soil (fallow), not as a sown crop', () => {
    const withTiles = winter.filter((f) => f.tiles.length > 0);
    expect(withTiles.length).toBeGreaterThan(0);
    for (const f of withTiles) {
      expect(f.growth).toBe(0);
      expect(f.fallow).toBe(true);
      expect(f.stage).toBe('fallow');
    }
  });
});
