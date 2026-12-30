/** How fast the crops in the fields grow under the climate's weather. */
import simData from '../../data/tuning.js';
import { MOIST_SOIL_MM } from './climate.js';

/** Degrees above climate.growingDegreeBase at which a crop grows its fastest. */
const FULL_GROWTH_DEGREES = 8;

/** How much of its fastest growth a crop makes on a day of `temperature` with
 *  `soilMoisture` mm in the ground, 0..1: a warm day in dust grows nothing. */
export function cropGrowthShare(temperature: number, soilMoisture: number): number {
  const warmth = Math.min(1, Math.max(0, (temperature - simData.climate.growingDegreeBase) / FULL_GROWTH_DEGREES));
  return warmth * Math.min(1, soilMoisture / MOIST_SOIL_MM);
}
