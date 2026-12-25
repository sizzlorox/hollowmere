/**
 * The founders' campfire: the hearth of everyone who camps. It burns while
 * anyone lives in a tent or has no finished home, and is lit again when someone
 * camps once more. With everyone at a hearth of their own it glows as embers
 * for data/sim.json `campfire.emberHours`, then lies cold.
 */
import simData from '../../../data/sim.json';
import { registerTownSystem, TICK_ORDER } from '../town-registry.js';
import type { SavedPart, SimSystem } from '../town-types.js';
import { tuning } from '../town-types.js';
import type { Town } from '../town.js';

const NAME = 'campfire';
const EMBER_TICKS = simData.campfire.emberHours * 60;

export type CampfireState = 'lit' | 'embers' | 'cold';

class Campfire implements SimSystem {
  readonly name = NAME;
  /** The tick the last camper moved out; null while someone camps. */
  private outSince: number | null = null;
  /** What `outSince` was last settled for. Homes change only when the town
   *  spreads them again, which these record (Town.rebalanceHomes), so the
   *  villagers are not searched every tick. */
  private seen = { population: NaN, houses: NaN, standing: '' };

  constructor(private readonly town: Town) {}

  onTick(): void {
    const { homesPopulation: population, homesHouses: houses, homesStanding: standing } = this.town;
    const { seen } = this;
    if (population === seen.population && houses === seen.houses && standing === seen.standing) return;
    this.seen = { population, houses, standing };
    this.outSince = this.anyoneCamps() ? null : (this.outSince ?? this.town.clock.ticks);
  }

  state(): CampfireState {
    if (this.outSince === null) return 'lit';
    return this.town.clock.ticks - this.outSince < EMBER_TICKS ? 'embers' : 'cold';
  }

  private anyoneCamps(): boolean {
    const { households } = this.town;
    return this.town.livingHomes().some((home) => home === null || home < tuning.startingHouses || households.stockOf(home) === null);
  }

  readonly saved: SavedPart = {
    key: NAME,
    take: () => ({ outSince: this.outSince }),
    read: (saved) => {
      const outSince = saved === undefined ? undefined : readOutSince(saved);
      return () => {
        this.seen = { population: NaN, houses: NaN, standing: '' };
        // A save from before the fire could go out: long out, if nobody camps.
        this.outSince = outSince === undefined ? (this.anyoneCamps() ? null : Math.max(0, this.town.clock.ticks - EMBER_TICKS)) : outSince;
      };
    },
  };
}

function readOutSince(saved: unknown): number | null {
  const outSince = (saved as { outSince?: unknown } | null)?.outSince;
  if (outSince === null || (Number.isInteger(outSince) && (outSince as number) >= 0)) return outSince as number | null;
  throw new RangeError('settlement.setState: campfire.outSince must be null or a whole number of 0 or more');
}

registerTownSystem({
  name: NAME,
  // After everything that moves people between homes.
  order: TICK_ORDER.skills + 10,
  create: (town) => (town.campPlan === null ? null : new Campfire(town)),
});

/** How the founders' campfire burns; cold in a town founded without a camp. */
export function campfireState(town: Town): CampfireState {
  return (town.systems.named(NAME) as Campfire | undefined)?.state() ?? 'cold';
}
