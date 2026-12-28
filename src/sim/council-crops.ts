/** The council and the fields: before each spring's sowing it says what every
 *  field grows (crops.ts planSowing). */
import type { ChronicleEntry, CouncilDecision, Problem, TownBoardKnowledge } from './council.js';
import { planSowing, TABLE_CROPS, tableCropWantedKg } from './crops.js';
import { SOWING_MONTH } from './economy.js';
import { goodsName } from './items.js';

/** The project that carries the turn out (town-projects.ts). */
export const ROTATE_FIELDS = 'rotate-fields';

/** A food shortfall this severe is a famine: every field goes to grain. */
const FAMINE_SEVERITY = 3;

/** The year's order of crops, at the council's first meeting in the month
 *  before the sowing; null when it was given already (`chronicle`) or changes
 *  nothing. It takes no budget and no builders: the farmers sow anyway. */
export function rotateFields(
  board: TownBoardKnowledge,
  problems: ReadonlyArray<Problem>,
  chronicle: ReadonlyArray<ChronicleEntry>,
): CouncilDecision | null {
  const { fields = [], population } = board;
  if (board.month !== SOWING_MONTH - 1) return null;
  if (chronicle.some((e) => e.projectId === ROTATE_FIELDS && e.year === board.year)) return null;
  const hungry = problems.some((p) => p.id === 'food-shortfall' && p.severity >= FAMINE_SEVERITY);
  const sowing = planSowing(fields, population, hungry);
  if (sowing.every((crop, i) => crop === fields[i].crop)) return null;

  const turns = TABLE_CROPS.flatMap(([crop]) => {
    const count = sowing.filter((planned) => planned === crop).length;
    return count > 0 ? [{ crop, count }] : [];
  });
  const order = turns.map(({ crop, count }) => `${goodsName(crop)} on ${count} of ${fields.length} fields`);
  const changed = sowing.flatMap((crop, i) => (crop !== fields[i].crop ? [i] : []));
  const shown = changed.find((i) => turns.some(({ crop }) => crop === sowing[i])) ?? changed[0];
  const reasons = hungry
    ? ['food runs short, and grain keeps longest']
    : [
        ...turns.map(
          ({ crop }) =>
            `${population} people eat ${Math.round(tableCropWantedKg(crop, population)!)} kg of ${goodsName(crop)} a year, spoilage included`,
        ),
        'a change of crop rests the soil',
      ];
  return {
    decision: `Council orders ${ROTATE_FIELDS}: ${[...order, `grain on ${order.length > 0 ? 'the rest' : 'every field'}`].join(', ')}`,
    type: 'project',
    projectId: ROTATE_FIELDS,
    // Where the chronicle leads: a field that turns to a table crop, if any does.
    site: fields[shown].site,
    sowing,
    budgetSpent: 0,
    reasons,
  };
}
