import { Settlement } from './src/sim/settlement.js';
import { TICKS_PER_YEAR } from './src/sim/config.js';

const s = new Settlement(42);
for (let t = 0; t < 2 * TICKS_PER_YEAR; t++) {
  s.tick();
}
const state = s.getState();
const genealogy = state.genealogy as { dead: boolean }[];
const living = genealogy.filter((g) => !g.dead).length;
console.log('pop:', state.population, 'living:', living, 'sync:', state.population === living);
console.log('records:', s.snapshot().records.length);
