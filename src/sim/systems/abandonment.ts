/** The last few people of a starved town leave it, and it stands empty. */
import simData from '../../../data/sim.json';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SimContext, SimSystem } from '../town-types.js';

class AbandonmentSystem implements SimSystem {
  readonly name = 'abandonment';
  onDay(ctx: SimContext): void {
    if (!ctx.state.starvedSinceHarvest || ctx.state.population > simData.migrant.abandonPopulation) return;
    for (const id of ctx.genealogy.leave()) ctx.markGenealogyDeath(id, 'left');
    ctx.state.population = 0;
  }
}

registerTownSystem({ name: 'abandonment', order: TICK_ORDER.food + 10, create: () => new AbandonmentSystem() });
