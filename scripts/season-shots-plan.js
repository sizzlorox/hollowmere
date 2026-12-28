/**
 * season-shots-plan.js: the frames `npm run season-shots` captures, and the
 * zero-placeholder verdict over them. Pure: scripts/season-shots.mjs drives
 * the screenshot harness with this list.
 *
 * Two sets (shotSet): 'seasons', seed 42 in its second year (year 0 is the
 * founding camp; by year 1 the town has houses, workshops and fields worth
 * looking at) except the working-villager close-up (see below); and
 * 'opening', seed 42 from tick 0 through its first week (openingShots).
 */

const SEED = 42;
const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
const MIDDAY = 12;

/**
 * @param {{ daysPerMonth: number, monthsPerYear: number }} calendar
 * @returns {{ name: string, what: string, seed: number, day: number, hour: number,
 *             select?: string, panel?: string, debug?: string, zoom?: number }[]}
 */
export function seasonShots(calendar) {
  const daysPerYear = calendar.daysPerMonth * calendar.monthsPerYear;
  const daysPerSeason = daysPerYear / SEASONS.length;
  /** Middle day of a season in year 1. */
  const mid = (season) => daysPerYear + season * daysPerSeason + Math.floor(daysPerSeason / 2);
  const summer = mid(1);
  const shots = SEASONS.map((season, i) => ({
    name: `season-${season}`,
    what: `${season} at midday`,
    seed: SEED,
    day: mid(i),
    hour: MIDDAY,
  }));
  return [
    ...shots,
    { name: 'night', what: 'a summer night at 23:00 (night lighting)', seed: SEED, day: summer, hour: 23 },
    {
      // Year 0: by year 1 no villager is seen out working at any hour tried
      // (docs/devlog/24-final.md, bug list). v4 Elric is at the herbalist.
      name: 'villagers-working',
      what: 'zoomed in on v4 Elric at work (the camera centres on the selection)',
      seed: SEED,
      day: summer - daysPerYear,
      hour: 10,
      select: 'villager:4',
      zoom: 3,
    },
    {
      name: 'panel-inspector',
      what: 'the inspector on a villager',
      seed: SEED,
      day: summer,
      hour: MIDDAY,
      select: 'villager:3',
      panel: 'inspector',
    },
    { name: 'panel-chronicle', what: 'the chronicle', seed: SEED, day: summer, hour: MIDDAY, panel: 'chronicle' },
    {
      name: 'panel-statistics',
      what: 'the statistics charts',
      seed: SEED,
      day: summer,
      hour: MIDDAY,
      panel: 'statistics',
    },
    {
      name: 'panel-overlay-fertility',
      what: 'the fertility debug overlay',
      seed: SEED,
      day: summer,
      hour: MIDDAY,
      panel: 'overlays',
      debug: 'fertility',
    },
  ];
}

/**
 * The opening week of seed 42, from the founding tick to day 7: the camp as
 * the settlers arrive, the first work, and every UI panel on the young town
 * (statistics at tick 0 and at the week's end, the chronicle with the
 * council's first orders, the inspector on a working villager, an overlay).
 * villager:0 Alden and villager:1 Branwen (select ids are genealogy ids) are
 * the two at work, at the hunter's lodge, through week one; the other six are
 * idle or looking for work (docs/devlog/tick0-first-week.md).
 * @param {{ daysPerMonth: number, monthsPerYear: number }} _calendar
 */
export function openingShots(_calendar) {
  return [
    {
      name: 'tick0-camp',
      what: 'tick 0 (day 1, 00:00): the eight settlers, tents, cart stockpile and campfire at night',
      seed: SEED,
      day: 0,
      hour: 0,
    },
    {
      name: 'tick0-statistics',
      what: 'tick 0: the statistics panel with the founding sample only',
      seed: SEED,
      day: 0,
      hour: 0,
      panel: 'statistics',
    },
    {
      name: 'day1-morning',
      what: 'day 1, 09:00: the camp in daylight, the first two settlers at work',
      seed: SEED,
      day: 0,
      hour: 9,
    },
    {
      name: 'day1-inspector',
      what: 'day 1, 09:00: the inspector on villager 1 Branwen, at work at the hunter lodge',
      seed: SEED,
      day: 0,
      hour: 9,
      select: 'villager:1',
      panel: 'inspector',
    },
    {
      name: 'day2-working',
      what: 'day 2, 10:00: zoomed in on villager 0 Alden at work (the camera centres on the selection)',
      seed: SEED,
      day: 1,
      hour: 10,
      select: 'villager:0',
      zoom: 3,
    },
    {
      name: 'day4-chronicle',
      what: "day 4, 12:00: the chronicle with the council's first orders; the deferral folded",
      seed: SEED,
      day: 3,
      hour: 12,
      panel: 'chronicle',
    },
    {
      name: 'day7-statistics',
      what: 'day 7, 12:00: the statistics charts, tick 0 to now, labelled by day',
      seed: SEED,
      day: 6,
      hour: 12,
      panel: 'statistics',
    },
    {
      name: 'day7-overlay-jobdemand',
      what: 'day 7, 12:00: the job-demand debug overlay',
      seed: SEED,
      day: 6,
      hour: 12,
      panel: 'overlays',
      debug: 'jobDemand',
    },
    {
      name: 'day7-evening',
      what: 'day 7, 20:00: evening light, campfire and chimney smoke',
      seed: SEED,
      day: 6,
      hour: 20,
    },
  ];
}

/** The shot sets `npm run season-shots -- --set <name>` captures, with the
 *  folder each writes its frames to by default, and the path (without
 *  extension) of its placeholder/stand-in table (.md and .json). */
const SETS = {
  seasons: { plan: seasonShots, out: 'docs/devlog/24-seasons', table: 'docs/devlog/season-shots' },
  opening: { plan: openingShots, out: 'docs/devlog/tick0-first-week', table: 'docs/devlog/tick0-first-week-shots' },
};

/**
 * @param {string} name
 * @param {{ daysPerMonth: number, monthsPerYear: number }} calendar
 */
export function shotSet(name, calendar) {
  const set = Object.hasOwn(SETS, name) ? SETS[name] : undefined;
  if (!set) throw new Error(`unknown set ${name}; sets: ${Object.keys(SETS).join(', ')}`);
  return { shots: set.plan(calendar), out: set.out, table: set.table };
}

/**
 * The report table: one row per frame with its placeholder and stand-in
 * counts (window.Hollowmere.placeholderCount / standInCount), then the
 * stand-in frames on screen across the set. Stand-ins are art made without a
 * paid generation (scripts/stand-ins.js); they are reported, not failed.
 * @param {{ name: string, placeholderCount: number | undefined | null,
 *           standInCount?: number | undefined | null }[]} results
 */
export function shotReport(results) {
  const cell = (n) => (typeof n === 'number' ? String(n) : 'unreported');
  const lines = [`${'frame'.padEnd(26)} | ${'placeholders'.padEnd(12)} | stand-ins`];
  for (const r of results)
    lines.push(`${r.name.padEnd(26)}   ${cell(r.placeholderCount).padEnd(12)}   ${cell(r.standInCount)}`);
  const counted = results.filter((r) => typeof r.standInCount === 'number');
  const total = counted.reduce((sum, r) => sum + r.standInCount, 0);
  const withAny = counted.filter((r) => r.standInCount > 0).length;
  lines.push(`stand-in frames on screen: ${total} in ${withAny} of ${results.length} shots`);
  return lines;
}

/** `key xN, ...` for draws per key, most-drawn first, then by key. */
function keyList(keys, fmt = (k) => k) {
  return Object.entries(keys)
    .sort(([a, n], [b, m]) => m - n || (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, n]) => `${fmt(k)} x${n}`)
    .join(', ');
}

/**
 * One message per frame that drew a placeholder (the coloured iso diamond the
 * renderer draws when no manifest art resolves; never flagged, always a
 * failure) or never reported a count. Names the keys that fell back when the
 * frame reported them (window.Hollowmere.placeholderKeys()).
 * @param {{ name: string, placeholderCount: number | undefined | null,
 *           placeholderKeys?: Record<string, number> | null }[]} results
 */
export function placeholderFailures(results) {
  const out = [];
  for (const r of results) {
    if (typeof r.placeholderCount !== 'number')
      out.push(`${r.name}: window.Hollowmere.placeholderCount was not reported`);
    else if (r.placeholderCount !== 0) {
      const keys =
        r.placeholderKeys && Object.keys(r.placeholderKeys).length > 0 ? ` (${keyList(r.placeholderKeys)})` : '';
      out.push(`${r.name}: ${r.placeholderCount} placeholders drawn${keys}`);
    }
  }
  return out;
}

/**
 * The no-placeholder check over a shot set, against the manifest's `assets`
 * (scripts/season-shots.mjs after capture, and validate-manifest.js --shots
 * on the committed table). Errors:
 *  - any placeholder drawn (placeholderFailures);
 *  - a stand-in count or key list the page did not report, or keys that do
 *    not add up to the count;
 *  - a key drawn as a stand-in that the manifest does not have, or does not
 *    flag `standIn: true` (the shots are stale, or the renderer is wrong).
 * onScreen: every flagged stand-in drawn, with its frames and shots, by key.
 * @param {{ name: string, placeholderCount: number | undefined | null,
 *           placeholderKeys?: Record<string, number> | null,
 *           standInCount?: number | undefined | null,
 *           standInKeys?: Record<string, number> | null }[]} results
 * @param {Record<string, { standIn?: unknown }>} assets
 */
export function checkShots(results, assets) {
  const errors = placeholderFailures(results);
  const onScreen = new Map();
  for (const r of results) {
    const counted = typeof r.standInCount === 'number';
    const listed = r.standInKeys !== null && typeof r.standInKeys === 'object';
    if (!counted) errors.push(`${r.name}: window.Hollowmere.standInCount was not reported`);
    if (!listed) errors.push(`${r.name}: window.Hollowmere.standInKeys was not reported`);
    if (!listed) continue;
    const sum = Object.values(r.standInKeys).reduce((a, n) => a + n, 0);
    if (counted && sum !== r.standInCount) {
      errors.push(`${r.name}: standInCount is ${r.standInCount} but standInKeys add up to ${sum}`);
    }
    for (const [key, n] of Object.entries(r.standInKeys)) {
      const entry = Object.hasOwn(assets, key) ? assets[key] : undefined;
      if (entry === undefined) errors.push(`${r.name}: drew ${key}, which is not in the manifest`);
      else if (entry?.standIn !== true)
        errors.push(`${r.name}: drew ${key} as a stand-in but the manifest does not flag it`);
      const seen = onScreen.get(key) ?? { key, frames: 0, shots: [] };
      seen.frames += n;
      seen.shots.push(r.name);
      onScreen.set(key, seen);
    }
  }
  const sorted = [...onScreen.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { errors, onScreen: sorted };
}

/**
 * The shot set's table as markdown lines (docs/devlog/season-shots.md): the
 * verdict, one row per shot (placeholders, stand-in frames, stand-in keys
 * drawn), then every flagged stand-in on screen with the shots that drew it.
 * @param {string} set
 * @param {{ name: string, placeholderCount: number | undefined | null,
 *           standInCount?: number | undefined | null,
 *           standInKeys?: Record<string, number> | null }[]} results
 * @param {{ errors: string[], onScreen: { key: string, frames: number, shots: string[] }[] }} check
 */
export function shotTable(set, results, check) {
  const cell = (n) => (typeof n === 'number' ? String(n) : 'unreported');
  const placeholders = results.reduce(
    (a, r) => a + (typeof r.placeholderCount === 'number' ? r.placeholderCount : 0),
    0,
  );
  const code = (k) => `\`${k}\``;
  const lines = [
    `## Placeholders and stand-ins on screen (\`--set ${set}\`)`,
    '',
    `Written by \`npm run season-shots -- --set ${set}\` from what the renderer drew in each`,
    'saved frame: `window.Hollowmere.placeholderCount` / `placeholderKeys()` (the coloured iso',
    'diamond drawn when no manifest art resolves: never allowed) and `standInCount` /',
    '`standInKeys()` (art flagged `"standIn": true` in the manifest: made without a paid',
    'PixelLab generation, drawn and listed, not hidden; scripts/stand-ins.js).',
    '`npm run validate-art -- --shots <this file>.json` re-checks the keys against the manifest.',
    '',
    `Unflagged placeholders: **${placeholders}** in ${results.length} shots: **${check.errors.length === 0 ? 'PASS' : 'FAIL'}**`,
    '',
  ];
  if (check.errors.length > 0) {
    lines.push('Errors:', '', ...check.errors.map((e) => `- ${e}`), '');
  }
  lines.push('| Shot | Unflagged placeholders | Stand-in frames | Stand-in keys drawn (frames) |', '|---|---|---|---|');
  for (const r of results) {
    const keys = r.standInKeys && Object.keys(r.standInKeys).length > 0 ? keyList(r.standInKeys, code) : 'none';
    lines.push(`| ${r.name} | ${cell(r.placeholderCount)} | ${cell(r.standInCount)} | ${keys} |`);
  }
  lines.push('', `### Flagged stand-ins on screen: ${check.onScreen.length} keys`, '');
  lines.push('| Flagged stand-in | Frames | Shots |', '|---|---|---|');
  for (const s of check.onScreen) lines.push(`| ${code(s.key)} | ${s.frames} | ${s.shots.join(', ')} |`);
  return lines;
}

export const TABLE_START = '<!-- season-shots table: written by npm run season-shots, do not edit by hand -->';
export const TABLE_END = '<!-- end season-shots table -->';

/**
 * Put the table into a devlog: replace what is between TABLE_START and
 * TABLE_END, or append the marked block when the doc has none yet. The rest
 * of the doc (its hand-written notes) is kept as it is.
 * @param {string | null} doc the devlog's text, or null when it does not exist
 * @param {string[]} table shotTable lines
 */
export function spliceTable(doc, table) {
  const block = [TABLE_START, ...table, TABLE_END].join('\n');
  const text = (doc ?? '').replace(/\r\n/g, '\n');
  const start = text.indexOf(TABLE_START);
  const end = text.indexOf(TABLE_END);
  if (start >= 0 && end > start) return `${text.slice(0, start)}${block}${text.slice(end + TABLE_END.length)}`;
  const body = text.trimEnd();
  return body === '' ? `${block}\n` : `${body}\n\n${block}\n`;
}
