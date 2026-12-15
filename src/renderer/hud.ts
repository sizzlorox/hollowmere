/**
 * The HUD strip's text. The viewer sees one status line (date, season, time,
 * weather, town counts) and the controls; every system's debug line (camera,
 * sprites, fps, particles, …) is behind the ` key. The strip used to run all
 * of those together, clamped to two lines with an ellipsis that cut off the
 * date and population.
 */
import { hudDateLabel } from '../ui/calendar.js';
import type { SimRenderState } from '../worker/render-state.js';
import { isLivestockId } from '../worker/render-livestock.js';
import { SEASONS } from './frame.js';
import { weatherKind } from './systems/weather.js';

/** Longest status (or controls) line: one row of the 13px monospace HUD on a
 *  1280-wide window (about 156 characters fit). */
export const HUD_STATUS_MAX_CHARS = 150;

/** The key that opens and closes the debug detail. */
export const HUD_DEBUG_KEY = '`';

export const HUD_CONTROLS = `drag to pan  ·  wheel to zoom  ·  click to inspect  ·  F follow  ·  ${HUD_DEBUG_KEY} debug detail`;

/** Between status segments. One space each side: the map-wide counts'
 *  labels ('map:', '(standing)') need the room in the 150-character row. */
export const HUD_SEP = ' · ';

/** Game minute as HH:MM. */
export function gameClockLabel(minute: number): string {
  const h = Math.floor(minute / 60) % 24;
  const m = Math.floor(minute % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** The viewer's one-line status for the sim's render state. The town counts
 *  (people, food, buildings) come first; the wild animal and tree totals are
 *  the whole map's (a 256x256 forest of 20k+ trees around a town of 13), so
 *  they sit after a 'map:' label. Trees are the ones standing now: seeding
 *  and dying move the count day by day, inside the ecology's crowding cap. */
export function hudStatus(s: SimRenderState, trees: number): string {
  const sky = weatherKind(s.climate);
  // Wild animals (the Wildlife chart's total) and the settlers' herd apart.
  const herd = s.animals.filter((a) => isLivestockId(a.id)).length;
  return [
    hudDateLabel(s.year, s.month, s.dayOfMonth),
    SEASONS[s.season % SEASONS.length],
    gameClockLabel(s.timeOfDay),
    `${s.climate.temperature.toFixed(0)} °C${sky === 'none' ? '' : ` ${sky}`}`,
    `${s.population} people`,
    `food ${Math.round(s.food)} kg`,
    `${s.buildings.length} buildings`,
    `map: ${s.animals.length - herd} animals${herd > 0 ? `, ${herd} herd` : ''}`,
    `${trees} trees (standing)`,
  ].join(HUD_SEP);
}

/** The strip's text, one row per line: the status and the controls, or with
 *  the detail open every debug line too. A renderer with no status source
 *  (the bench world) shows its debug lines. */
export function hudText(status: readonly string[], debug: readonly string[], showDebug: boolean): string {
  if (showDebug) return [...status, ...debug].join('\n');
  if (status.length === 0) return [...debug, HUD_CONTROLS].join('\n');
  return [...status, HUD_CONTROLS].join('\n');
}
