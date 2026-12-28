import { expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { fastForward, init, load, save, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

/** Older saves hold fields that were ordered where no ground was free. */
it('cuts a ripe field a loaded save has no plot for', async () => {
  init(42);
  fastForward(TICKS_PER_YEAR / 2 + TICKS_PER_DAY);
  const { economy } = ww.settlement!;
  const plots = ww.settlement!.getBuildingSites().filter((s) => s.typeId === 'field').length;
  while (economy.getFields().length <= plots) economy.addField('grain');
  const state = economy.getState();
  economy.setState({ ...state, fields: state.fields.map((f) => ({ ...f, crop: 'grain', growth: 1, plantedDay: 60 })) });
  await load(await save());

  tick();

  expect(ww.settlement!.economy.getFields()[plots]).toMatchObject({ growth: 0, plantedDay: null });
}, 600_000);
