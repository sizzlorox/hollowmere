/**
 * What a building is doing right now, in one line for the inspector (BRIEF:
 * "for any building, its workers, its stock and what it is doing now"). Read
 * from the same state the sim acts on: a workshop's recipe progress and the
 * town store it draws on, a site's delivered materials, a house's hearth, a
 * field's crop. Pure reads: nothing here changes the town.
 */
import simData from '../../data/sim.json';
import type { SimRecipe } from '../../data/sim.d.js';
import { Building, buildingType } from '../sim/building.js';
import { buildingFrozen } from '../sim/construction.js';
import type { Entity } from '../sim/ecs.js';
import { EconomySystem } from '../sim/economy.js';
import { ItemPile } from '../sim/haul.js';
import { goodsName as goods } from '../sim/items.js';
import { builderCanWork, jobSkillOf } from '../sim/jobs.js';
import type { Settlement } from '../sim/settlement.js';
import { gatheringOf } from '../sim/systems/gathering.js';
import { stoneworkOf } from '../sim/systems/stonework.js';
import { tavernOf } from '../sim/systems/tavern.js';
import { traderOf } from '../sim/systems/trader.js';
import { wellOf } from '../sim/systems/well.js';

const RECIPES = simData.economy.recipes as unknown as readonly SimRecipe[];

/** What making each recipe's output looks like, by output item. */
const CRAFT: Readonly<Record<string, string>> = {
  firewood: 'splitting logs into firewood',
  plank: 'sawing logs into planks',
  charcoal: 'burning logs into charcoal',
  iron: 'smelting ore into iron',
  tool: 'forging iron into tools',
  cloth: 'weaving wool into cloth',
  hide: 'curing leather into hides',
  clothing: 'sewing hides and cloth into clothing',
  flour: 'grinding grain into flour',
  bread: 'baking flour into bread',
  cheese: 'turning milk into cheese',
  remedies: 'brewing herbs into remedies',
  pottery: 'firing clay into pottery',
  malt: 'malting grain',
  ale: 'brewing malt into ale',
};

/** The work of the staffed places that follow no recipe. */
const GATHERING: Readonly<Record<string, string>> = {
  forester: 'felling trees',
  quarry: 'cutting stone',
  mine: 'digging ore',
  hunterLodge: 'hunting game',
  fisherHut: 'fishing',
  foragerHut: 'gathering wild food',
  orchard: 'tending the fruit trees',
  pasture: 'tending the herd',
  smokehouse: 'smoking food',
};

/** What the buildings nobody works in are for. */
const SERVICE: Readonly<Record<string, string>> = {
  stockpileYard: 'storing goods',
  storehouse: 'storing goods',
  cellar: 'keeping food cool',
  townBoard: 'showing the stock levels',
  burialGround: 'resting place of the dead',
  school: 'open for lessons',
  chapel: 'open for gatherings',
  bridge: 'open to cross',
};

/** Rounded as the inspector's bars are, so the line agrees with them. */
const percent = (share: number): string => `${Math.round(share * 100)}%`;

/** Who holds a job at the building, and whether any of them is there now. */
export interface Staff {
  readonly workers: number;
  readonly atWork: boolean;
}

/** The activity line of building `entity`, staffed by `staff`, with
 *  `residents` living in it. */
export function buildingActivity(settlement: Settlement, entity: Entity, staff: Staff, residents: number): string {
  const { world } = settlement.agentView();
  const b = world.getComponent(entity, Building);
  if (!b) return '';
  if (b.state === 'abandoned') return 'abandoned';
  if (b.state === 'ruin') return 'in ruins';
  if (b.wantsBuilder()) return siteActivity(settlement, b, world.getComponent(entity, ItemPile), staff);
  if (buildingType(b.typeId).category === 'housing') return houseActivity(settlement, entity, residents);
  if (b.typeId === 'field') return fieldActivity(settlement, entity, staff);
  if (b.typeId === 'tavern') return tavernOf(settlement).activity(world, settlement['clock'].ticks);
  if (b.typeId === 'tradingPost') return traderOf(settlement).activity();
  if (b.typeId === 'well') return wellOf(settlement).activity(entity);
  // Damaged workplaces keep working until they are repaired or fall down.
  if (jobSkillOf(b.typeId, b.state) === null) return SERVICE[b.typeId] ?? 'in use';
  if (staff.workers === 0) return gatheringOf(settlement)?.restingBecause(entity) ?? stoneworkOf(settlement)?.restingBecause(entity) ?? 'no worker';
  const recipes = RECIPES.filter((r) => r.building === b.typeId);
  if (recipes.length > 0) return workshopActivity(settlement, recipes, staff);
  return staff.atWork ? (GATHERING[b.typeId] ?? 'at work') : 'workers away';
}

/** A site being built or repaired: what has been brought, then the work. */
function siteActivity(settlement: Settlement, b: Building, pile: ItemPile | undefined, staff: Staff): string {
  const repair = b.state === 'damaged' ? b.repair : null;
  const required = repair ? repair.materials : buildingType(b.typeId).materials;
  const delivered = [...required].map(([id, need]) => {
    const used = repair ? 0 : (b.consumed.get(id) ?? 0);
    return { id, need, have: Math.min(need, used + (pile?.quantityOf(id) ?? 0)) };
  });
  // A stocked repair has already taken its materials off the pile.
  const waiting = !repair?.stocked && delivered.some((m) => m.have < m.need - 1e-9);
  const parts: string[] = [];
  if (b.state === 'planned') parts.push(`clearing the site, ${percent(b.progress)}`);
  if (waiting) parts.push(`${delivered.map((m) => `${Math.floor(m.have + 1e-9)}/${m.need} ${goods(m.id)}`).join(', ')} delivered`);
  else if (repair) parts.push(`condition ${percent(b.condition)}`);
  else if (b.state !== 'planned') parts.push(`building, ${percent(b.progress)}`);
  if (buildingFrozen(settlement['lastConstructionWeather']())) parts.push('stopped by frost');
  else if (!staff.atWork && builderCanWork(b, pile)) parts.push(staff.workers === 0 ? 'no builder' : 'builder away');
  return `${repair ? 'under repair' : 'under construction'}: ${parts.join('; ')}`;
}

function houseActivity(settlement: Settlement, entity: Entity, residents: number): string {
  if (settlement.hearthBurning(entity)) return 'hearth lit';
  if (residents === 0) return 'standing empty';
  if (!EconomySystem.heatingSeason(settlement['clock'].season)) return 'hearth out until winter';
  // A damaged house is still a home that burns its wood (home-stock.ts), though
  // hearthBurning counts only sound ones.
  const home = settlement['households'].stockIn(entity);
  return home !== null && (home.lit || home.firewoodKg > 0) ? 'hearth lit' : 'hearth cold: no firewood';
}

/** Field i of the economy lies on the i-th field building (Settlement.getFields). */
function fieldActivity(settlement: Settlement, entity: Entity, staff: Staff): string {
  const plots = settlement.getBuildingSites().filter((s) => s.typeId === 'field');
  const field = settlement.getFields()[plots.findIndex((s) => s.entity === entity)];
  if (!field || field.crop === null) return 'lying fallow';
  if (!field.sown) return 'bare until the spring sowing';
  return `growing ${goods(field.crop)}, ${percent(field.growth)}${staff.workers === 0 ? '; no worker' : ''}`;
}

/** What the workshop's recipes are at, by the rules of EconomySystem.produce:
 *  a full store rests a recipe, and a batch needs its inputs in the store. */
function workshopActivity(settlement: Settlement, recipes: readonly SimRecipe[], staff: Staff): string {
  const economy = settlement['economy'];
  const population = settlement.getPopulation();
  const running: string[] = [];
  const lacking = new Set<string>();
  const full: string[] = [];
  for (const r of recipes) {
    if (economy.getStock(r.outputId) >= economy['stockTarget'](r.outputId, population)) {
      full.push(goods(r.outputId));
      continue;
    }
    // Without tools a batch is smaller and takes less in.
    const share = r.requiresTool && economy.getStock('tool') <= 0 ? simData.economy.toolRequirementMultiplier : 1;
    const kept = (r.keepInputPerPerson ?? 0) * population;
    const missing = Object.entries(r.inputs).filter(([id, qty]) => economy.getStock(id) < qty * share + kept);
    for (const [id] of missing) lacking.add(goods(id));
    if (missing.length === 0) {
      running.push(`${CRAFT[r.outputId] ?? `making ${goods(r.outputId)}`}, ${percent(economy['recipeProgress'].get(r.outputId) ?? 0)}`);
    }
  }
  if (running.length > 0) return running.join('; ') + (staff.atWork ? '' : ' (workers away)');
  if (lacking.size > 0) return `waiting for ${[...lacking].join(' and ')}`;
  // The store is full, but its workers still carry goods to the yard (haul.ts
  // WorkLoadSystem), so a watcher sees them busy.
  return `enough ${full.join(' and ')} in store; ${staff.atWork ? 'readying a load for the yard' : 'resting'}`;
}
