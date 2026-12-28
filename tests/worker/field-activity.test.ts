import { expect, it } from 'vitest';
import { TICKS_PER_DAY, TICKS_PER_YEAR } from '../../src/sim/config.js';
import { Position } from '../../src/sim/position.js';
import { buildingAgent } from '../../src/worker/agent-detail.js';
import { fastForward, init, tick } from '../../src/worker/index.js';
import { ww } from '../../src/worker/state.js';

/** Whoever was born in the town has no body to stand in the field, yet cuts. */
it('the inspector says a field is being cut by a farmer born in the town', () => {
  init(42);
  fastForward(TICKS_PER_YEAR / 2 + TICKS_PER_DAY);
  const town = ww.settlement!;
  const state = town.economy.getState();
  town.economy.setState({
    ...state,
    fields: state.fields.map((f) => ({ ...f, crop: 'grain', growth: 1, plantedDay: 60 })),
  });
  const plots = town.getBuildingSites().flatMap((s, id) => (s.typeId === 'field' ? [{ id, entity: s.entity }] : []));
  for (const [entity, job] of town.jobs) {
    if (plots.some((p) => p.entity === job.workplace)) town.world.removeComponent(entity, Position);
  }
  let said: string | undefined;
  for (let i = 0; i < TICKS_PER_DAY && said === undefined; i++) {
    const before = town.economy.getFields().map((f) => f.cutMinutes);
    tick();
    const at = town.economy.getFields().findIndex((f, n) => f.cutMinutes > before[n]);
    if (at >= 0) said = buildingAgent(plots[at].id)!.activity;
  }
  expect(said).toMatch(/^cutting the ripe grain, \d+% done$/);
}, 600_000);
