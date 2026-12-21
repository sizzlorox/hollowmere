/**
 * The HUD strip's text. The viewer sees one status line (date, season, time,
 * weather, town counts) and the controls; every system's debug line (camera,
 * sprites, fps, particles, …) is behind the ` key. The strip used to run all
 * of those together, clamped to two lines with an ellipsis that cut off the
 * date and population.
 */
import { hudDateLabel } from '../ui/calendar.js';
import { townStructures, type SimRenderState } from '../worker/render-state.js';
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

function plural(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}

/** The town's structures as the frame draws them: every building entity
 *  once, the founders' tents and stockpile yard included (the brief lists
 *  them as housing and storage buildings), with the sites still going up
 *  named apart when `detail` is on. The opening frame used to say
 *  '2 buildings' (two planned outlines) over 3 tents and a stockpile yard. */
export function townLabel(s: Pick<SimRenderState, 'buildings' | 'camp'>, detail = true): string {
  const t = townStructures(s);
  const total = t.buildings + t.sites + t.tents + (t.stockpile ? 1 : 0);
  return `${plural(total, 'building')}${detail && t.sites > 0 ? ` (${plural(t.sites, 'site')})` : ''}`;
}

/** The viewer's one-line status for the sim's render state. The town counts
 *  (people, food, buildings as drawn: townLabel) come first; the wild animal and tree totals are
 *  the whole map's (a 256x256 forest of 20k+ trees around a town of 13), so
 *  they sit after a 'map:' label. Trees are the ones standing now: seeding
 *  and dying move the count day by day, inside the ecology's crowding cap. */
export function hudStatus(s: SimRenderState, trees: number): string {
  const sky = weatherKind(s.climate);
  // Wild animals (the Wildlife chart's total) and the settlers' herd apart.
  const herd = s.animals.filter((a) => isLivestockId(a.id)).length;
  const line = (detail: boolean) => [
    hudDateLabel(s.year, s.month, s.dayOfMonth),
    SEASONS[s.season % SEASONS.length],
    gameClockLabel(s.timeOfDay),
    `${s.climate.temperature.toFixed(0)} °C${sky === 'none' ? '' : ` ${sky}`}`,
    `${s.population} people`,
    `food ${Math.round(s.food)} kg`,
    townLabel(s, detail),
    `map: ${s.animals.length - herd} animals${herd > 0 ? `, ${herd} herd` : ''}`,
    `${trees} trees (standing)`,
  ].join(HUD_SEP);
  // The sites detail is the one segment that gives way when the row is full.
  const full = line(true);
  return full.length <= HUD_STATUS_MAX_CHARS ? full : line(false);
}

/** The strip's text, one row per line: the status and the controls, or with
 *  the detail open every debug line too. A renderer with no status source
 *  (the bench world) shows its debug lines. */
export function hudText(status: readonly string[], debug: readonly string[], showDebug: boolean): string {
  if (showDebug) return [...status, ...debug].join('\n');
  if (status.length === 0) return [...debug, HUD_CONTROLS].join('\n');
  return [...status, HUD_CONTROLS].join('\n');
}
