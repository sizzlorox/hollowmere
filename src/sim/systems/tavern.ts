/**
 * Evenings at the tavern (tavern.ts) as a town system: who is called, why they
 * go, where they stand and whose fire they share. Serves whoever has arrived
 * before skills reads the mood it lifts.
 */
import { Building } from '../building.js';
import type { Entity } from '../ecs.js';
import { flagKey, registerMindPieces } from '../mind-tables.js';
import type { NeedsInputs } from '../needs.js';
import { CLOSES, OPENS, TAVERN_ACTION, TAVERN_GOAL, TavernSystem } from '../tavern.js';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { MotiveCall, SimContext, SimSystem, WakeCall } from '../town-types.js';
import type { Town } from '../town.js';
import type { Villager } from '../villager.js';

const NAME = 'tavern';
/** Score of an evening at the tavern: just above the most diligent work
 *  (0.4 + 0.5 by day + 0.5 diligence). */
const TAVERN_PRIORITY = 1.5;

registerMindPieces({
  actions: [{ id: TAVERN_ACTION, cost: 1, isApplicable: (s) => !s.merry, apply: (s) => ({ ...s, merry: true }) }],
  goals: [{ id: TAVERN_GOAL, facts: { merry: true }, isSatisfied: (s) => s.merry === true }],
  facts: { merry: { start: false, key: flagKey } },
});

class TavernEvenings implements SimSystem {
  readonly name = NAME;
  readonly tavern: TavernSystem;

  constructor(private readonly town: Town) {
    this.tavern = new TavernSystem(town.skills, {
      genealogyOf: (entity) => town.entityToGenealogy.get(entity),
      walkable: (x, y) => town.moveGrid === null || town.moveGrid.cost(x, y).walkable,
      aleInStore: () => town.economy.getStock('ale'),
      drawAle: (amount) => town.economy.withdraw('ale', amount),
      noTravel: () => town.movement === null,
    });
  }

  /** Opening time calls the evening's guests, closing time sends them home. */
  readonly wakeCalls: readonly WakeCall[] = [
    {
      isDue: ({ timeOfDay }) => timeOfDay === OPENS,
      reaches: (entity, _mind, { ticks }) => this.tavern.seatOf(this.town.world, entity, ticks) !== null,
    },
    { isDue: ({ timeOfDay }) => timeOfDay === CLOSES, reaches: (_entity, mind) => mind.currentGoalId === TAVERN_GOAL },
  ];

  activity(entity: Entity): string | undefined {
    const { world, clock } = this.town;
    return world.getComponent(entity, Building)?.typeId === 'tavern'
      ? this.tavern.activity(world, clock.ticks)
      : undefined;
  }

  /** An evening out beats work, never hunger, cold or illness. */
  motives({ entity, tick, pressed, consider }: MotiveCall): void {
    if (!pressed && this.tavern.seatOf(this.town.world, entity, tick) !== null) {
      consider(TAVERN_GOAL, 'personal', undefined, TAVERN_PRIORITY);
    }
  }

  placeFor(entity: Entity, actionId: string): [number, number] | null | undefined {
    return actionId === TAVERN_ACTION ? this.tavern.seatOf(this.town.world, entity, this.town.clock.ticks) : undefined;
  }

  /** Its guests share the tavern's fire: as warm as at home. */
  needsInput(entity: Entity, villager: Villager, input: NeedsInputs): void {
    const { town } = this;
    if (
      !town.hearthsBurn ||
      !town.isAwayFromHome(entity, villager) ||
      !this.tavern.isGuest(town.world, entity, town.clock.ticks)
    )
      return;
    input.sheltered = town.state.houses > 0;
    input.homeFirewood = town.hasHearth(villager);
  }

  onTick(ctx: SimContext): void {
    this.tavern.tick(this.town.world, ctx.tick);
  }
}

registerTownSystem({ name: NAME, order: TICK_ORDER.tavern, create: (town) => new TavernEvenings(town) });

/** The tavern of a running town, for the inspector and the renderer. */
export function tavernOf(town: Town): TavernSystem {
  return town.systems.get(TavernEvenings).tavern;
}
