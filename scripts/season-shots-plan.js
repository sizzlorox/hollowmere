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
    { name: 'panel-inspector', what: 'the inspector on a villager', seed: SEED, day: summer, hour: MIDDAY, select: 'villager:3', panel: 'inspector' },
    { name: 'panel-chronicle', what: 'the chronicle', seed: SEED, day: summer, hour: MIDDAY, panel: 'chronicle' },
    { name: 'panel-statistics', what: 'the statistics charts', seed: SEED, day: summer, hour: MIDDAY, panel: 'statistics' },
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
    { name: 'tick0-camp', what: 'tick 0 (day 1, 00:00): the eight settlers, tents, cart stockpile and campfire at night', seed: SEED, day: 0, hour: 0 },
    { name: 'tick0-statistics', what: 'tick 0: the statistics panel with the founding sample only', seed: SEED, day: 0, hour: 0, panel: 'statistics' },
    { name: 'day1-morning', what: 'day 1, 09:00: the camp in daylight, the first two settlers at work', seed: SEED, day: 0, hour: 9 },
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
    { name: 'day4-chronicle', what: "day 4, 12:00: the chronicle with the council's first orders; the deferral folded", seed: SEED, day: 3, hour: 12, panel: 'chronicle' },
    { name: 'day7-statistics', what: 'day 7, 12:00: the statistics charts, tick 0 to now, labelled by day', seed: SEED, day: 6, hour: 12, panel: 'statistics' },
    {
      name: 'day7-overlay-jobdemand',
      what: 'day 7, 12:00: the job-demand debug overlay',
      seed: SEED,
      day: 6,
      hour: 12,
      panel: 'overlays',
      debug: 'jobDemand',
    },
    { name: 'day7-evening', what: 'day 7, 20:00: evening light, campfire and chimney smoke', seed: SEED, day: 6, hour: 20 },
  ];
}

/** The shot sets `npm run season-shots -- --set <name>` captures, with the
 *  folder each writes to by default. */
const SETS = {
  seasons: { plan: seasonShots, out: 'docs/devlog/24-seasons' },
  opening: { plan: openingShots, out: 'docs/devlog/tick0-first-week' },
};

/**
 * @param {string} name
 * @param {{ daysPerMonth: number, monthsPerYear: number }} calendar
 */
export function shotSet(name, calendar) {
  const set = Object.hasOwn(SETS, name) ? SETS[name] : undefined;
  if (!set) throw new Error(`unknown set ${name}; sets: ${Object.keys(SETS).join(', ')}`);
  return { shots: set.plan(calendar), out: set.out };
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
  for (const r of results) lines.push(`${r.name.padEnd(26)}   ${cell(r.placeholderCount).padEnd(12)}   ${cell(r.standInCount)}`);
  const counted = results.filter((r) => typeof r.standInCount === 'number');
  const total = counted.reduce((sum, r) => sum + r.standInCount, 0);
  const withAny = counted.filter((r) => r.standInCount > 0).length;
  lines.push(`stand-in frames on screen: ${total} in ${withAny} of ${results.length} shots`);
  return lines;
}

/**
 * One message per frame that drew a placeholder or never reported a count.
 * @param {{ name: string, placeholderCount: number | undefined | null }[]} results
 */
export function placeholderFailures(results) {
  const out = [];
  for (const r of results) {
    if (typeof r.placeholderCount !== 'number') out.push(`${r.name}: window.Hollowmere.placeholderCount was not reported`);
    else if (r.placeholderCount !== 0) out.push(`${r.name}: ${r.placeholderCount} placeholders drawn`);
  }
  return out;
}
