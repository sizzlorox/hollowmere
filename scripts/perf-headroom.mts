/**
 * npm run -s perf-headroom
 *
 * Warns before the simulation is too slow to merge. Reads the score the
 * one-year test of tests/perf.test.ts left (the gate has just run it as
 * "test-perf"), prints it, and when it is above 90% of the limit puts a finding
 * in wololo's queue (`wololo queue list`), one at a time: the gate shows
 * nothing of a step that passes, so a printed warning alone would be read by
 * nobody. Devlog 72: the simulation slowed by 14% over several merges, and the
 * first to hear of it was the merge that failed.
 *
 * A score counts once, and only for the code it was measured on. Without one
 * this runs the test itself, so a second run by hand measures anew.
 *
 * Only warns: over the limit it is the step "test-perf" that fails. Exits 1
 * when it could not measure or could not leave its warning.
 * Gate step "perf-headroom" in wololo.config.json.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from './is-main.mjs';

/** Share of the limit above which the next features may not fit. */
const WARN_ABOVE = 0.9;
const SOURCE = 'perf-headroom';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SPEED_TEST = join('tests', 'perf.test.ts');
/** What the speed test runs: a score is good until something here changes. */
const MEASURED = ['src', 'data', join('tests', 'perf'), SPEED_TEST];
const scoreFile = (root: string): string => join(root, 'out', 'perf-score.json');

export interface Score {
  readonly cost: number;
  readonly limit: number;
}

/** What this reads of a finding in the queue. */
export interface Finding {
  readonly source: string;
  readonly status: 'open' | 'grouped' | 'done' | 'dropped';
}

/** Leave the `cost` of a year, in calibration units, for `takeScore`. */
export function keepScore(cost: number, root = ROOT): void {
  mkdirSync(dirname(scoreFile(root)), { recursive: true });
  writeFileSync(scoreFile(root), JSON.stringify({ cost }));
}

/** When `path`, or anything under it, last changed (ms); 0 for none. A
 *  directory changes when a file in it is added, renamed or deleted. */
function changedAt(path: string): number {
  const stat = statSync(path, { throwIfNoEntry: false });
  if (!stat?.isDirectory()) return stat?.mtimeMs ?? 0;
  return Math.max(stat.mtimeMs, ...readdirSync(path).map((name) => changedAt(join(path, name))));
}

/** The cost `keepScore` left, and gone with this look; null when there is none
 *  or the code has changed since. */
export function takeScore(root = ROOT): number | null {
  const file = scoreFile(root);
  const keptAt = changedAt(file);
  if (keptAt === 0) return null;
  const text = readFileSync(file, 'utf8');
  rmSync(file);
  if (MEASURED.some((path) => changedAt(join(root, path)) > keptAt)) return null;
  const found = /^\{"cost":(\d+(?:\.\d+)?)\}$/.exec(text);
  if (found === null) throw new Error(`${file} holds no score: ${text.slice(0, 200)}`);
  return Number(found[1]);
}

/** The limit tests/perf.test.ts sets, from its `source`. */
export function readLimit(source: string): number {
  const found = /const BUDGET_UNITS = ([\d_]+);/.exec(source);
  if (found === null) throw new Error('tests/perf.test.ts sets no limit (BUDGET_UNITS)');
  return Number(found[1].replaceAll('_', ''));
}

const scoreText = ({ cost, limit }: Score): string =>
  `${cost.toFixed(0)} of ${limit} units, ${((100 * cost) / limit).toFixed(1)}% of the limit`;

/** The finding to queue for `score` at `commit`; null when there is room
 *  enough, or an earlier warning in `queue` is not settled yet. */
export function headroomAlarm(score: Score, queue: readonly Finding[], commit: string) {
  if (score.cost <= WARN_ABOVE * score.limit) return null;
  if (queue.some(({ source, status }) => source === SOURCE && (status === 'open' || status === 'grouped'))) return null;
  const earlier = queue.filter(({ source }) => source === SOURCE).length;
  return {
    id: earlier === 0 ? commit : `${commit}.${earlier}`,
    source: SOURCE,
    title: `The simulation is close to its speed limit: a year costs ${scoreText(score)} (tests/perf.test.ts)`,
    body: `Measured at ${commit}. Above 100% no step can merge. Find what slowed the simulation and win the room back (docs/devlog/72-room-under-the-speed-limit.md); never raise the limit. One run reads a few percent high or low: repeat with npm run -s perf-headroom.`,
  };
}

/** What `command` prints. Throws when it fails. */
function outputOf(command: string, input?: string): string {
  const run = spawnSync(command, { cwd: ROOT, shell: true, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0) throw new Error(`${command} failed (exit ${run.status}):\n${run.stdout}${run.stderr}`);
  return run.stdout;
}

/** The cost of a year measured now. The test may fail (over the limit); it must leave a score. */
function measure(): number {
  const run = spawnSync('npx vitest run --minWorkers=1 --maxWorkers=1 tests/perf.test.ts -t "simulates seed 42"', {
    cwd: ROOT,
    shell: true,
    encoding: 'utf8',
  });
  const cost = takeScore();
  if (cost === null) throw new Error(`tests/perf.test.ts left no score:\n${`${run.stdout}${run.stderr}`.slice(-2000)}`);
  return cost;
}

function main(): void {
  const kept = takeScore();
  const score = { cost: kept ?? measure(), limit: readLimit(readFileSync(join(ROOT, SPEED_TEST), 'utf8')) };
  console.log(
    `perf-headroom: ${scoreText(score)} (${kept === null ? 'measured now' : 'measured by the last speed test'})`,
  );
  if (score.cost <= WARN_ABOVE * score.limit) return;
  const { data: queue } = JSON.parse(outputOf('npx wololo queue list --status all --json')) as { data: Finding[] };
  const alarm = headroomAlarm(score, queue, outputOf('git rev-parse --short HEAD').trim());
  if (alarm !== null) outputOf('npx wololo queue add --stdin', JSON.stringify(alarm));
  console.warn(
    `perf-headroom: WARNING, above ${WARN_ABOVE * 100}% of the limit; ${alarm === null ? 'a warning is already' : 'warning now'} in wololo queue list`,
  );
}

if (isMain(import.meta.url)) main();
