/** The last few people of a starved town, outnumbered by its dead, leave it, and it stands empty. */
import simData from '../../../data/tuning.js';
import { deadCount } from '../town-board.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { Town } from '../town.js';
import type { SimContext, SimSystem } from '../town-types.js';

class AbandonmentSystem implements SimSystem {
  readonly name = 'abandonment';
  constructor(private readonly town: Town) {}

  onDay(ctx: SimContext): void {
    const { starvedSinceHarvest, population } = ctx.state;
    if (!starvedSinceHarvest || population > simData.migrant.abandonPopulation) return;
    if (deadCount(this.town) <= population) return;
    for (const id of ctx.genealogy.leave()) ctx.markGenealogyDeath(id, 'left');
    ctx.state.population = 0;
  }
}

registerTownSystem({
  name: 'abandonment',
  order: TICK_ORDER.food + 10,
  create: (town) => new AbandonmentSystem(town),
});
