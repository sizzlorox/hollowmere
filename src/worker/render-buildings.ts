/** The town's buildings as the renderer is sent them (render-state.ts). */
import type { Settlement } from '../sim/settlement.js';
import { tavernOf } from '../sim/systems/tavern.js';

/** One building entity: construction site or finished building. `stage` is
 *  the building state machine state; `footprint` is relative to (x, y). */
export interface RenderBuilding {
  id: number;
  typeId: string;
  x: number;
  y: number;
  stage: string;
  footprint: ReadonlyArray<{ dx: number; dy: number }>;
  /** The hearth burns today (a standing house on a day firewood was burned):
   *  the renderer draws chimney smoke. */
  hearth: boolean;
  /** Guests are being served here now (the tavern of an evening): the renderer
   *  lights its windows. Absent: no. */
  serving?: boolean;
  /** Fire is on at least one footprint tile. */
  burning: boolean;
}

/** Every building of the town; `fireTiles` holds the burning tiles as "x,y". */
export function renderBuildings(settlement: Settlement, fireTiles: ReadonlySet<string>): RenderBuilding[] {
  const { world } = settlement.agentView();
  const tick = settlement['clock'].ticks;
  return settlement.getBuildingSites().map((b) => ({
    id: b.entity,
    typeId: b.typeId,
    x: b.x,
    y: b.y,
    stage: b.state,
    footprint: b.footprint.map((f) => ({ dx: f.dx, dy: f.dy })),
    hearth: settlement.hearthBurning(b.entity),
    serving: tavernOf(settlement).servingAt(world, b.entity, tick),
    burning: b.footprint.some((f) => fireTiles.has(`${b.x + f.dx},${b.y + f.dy}`)),
  }));
}
