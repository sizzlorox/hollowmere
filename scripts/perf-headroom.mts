/**
 * npm run -s perf-headroom
 *
 * Warns before the simulation is too slow to merge. Runs the one-year test of
 * tests/perf.test.ts, prints its score, and when that is above 90% of the
 * limit puts a finding in wololo's queue (`wololo queue list`), one at a time:
 * the gate shows nothing of a step that passes, so a printed warning alone
 * would be read by nobody. Devlog 72: the simulation slowed by 14% over several
 * merges, and the first to hear of it was the merge that failed.
 *
 * Only warns: over the limit it is the step "test-perf" that fails. Exits 1
 * when it could not measure or could not leave its warning.
 * Gate step "perf-headroom" in wololo.config.json.
 */
import { spawnSync } from 'node:child_process';
import { isMain } from './is-main.mjs';

/** Share of the limit above which the next features may not fit. */
const WARN_ABOVE = 0.9;
const SOURCE = 'perf-headroom';

export interface Score {
  readonly cost: number;
  readonly limit: number;
}

/** What this reads of a finding in the queue. */
export interface Finding {
  readonly source: string;
  readonly status: 'open' | 'grouped' | 'done' | 'dropped';
}

/** The score in the output of tests/perf.test.ts. */
export function readScore(output: string): Score {
  const found = /cost (\d+) of (\d+) units/.exec(output);
  if (found === null) throw new Error(`tests/perf.test.ts printed no score:\n${output.slice(-2000)}`);
  return { cost: Number(found[1]), limit: Number(found[2]) };
}

const scoreText = ({ cost, limit }: Score): string => `${cost} of ${limit} units, ${((100 * cost) / limit).toFixed(1)}% of the limit`;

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

/** What `command` prints. Throws when it fails, unless its output is wanted `evenIfItFails`. */
function outputOf(command: string, { input, evenIfItFails = false }: { input?: string; evenIfItFails?: boolean } = {}): string {
  const run = spawnSync(command, { shell: true, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
  if (run.status !== 0 && !evenIfItFails) throw new Error(`${command} failed (exit ${run.status}):\n${run.stdout}${run.stderr}`);
  return `${run.stdout}${evenIfItFails ? run.stderr : ''}`;
}

function main(): void {
  const score = readScore(outputOf('npx vitest run --minWorkers=1 --maxWorkers=1 tests/perf.test.ts -t "simulates seed 42"', { evenIfItFails: true }));
  console.log(`perf-headroom: ${scoreText(score)}`);
  if (score.cost <= WARN_ABOVE * score.limit) return;
  const { data: queue } = JSON.parse(outputOf('npx wololo queue list --status all --json')) as { data: Finding[] };
  const alarm = headroomAlarm(score, queue, outputOf('git rev-parse --short HEAD').trim());
  if (alarm !== null) outputOf('npx wololo queue add --stdin', { input: JSON.stringify(alarm) });
  console.warn(`perf-headroom: WARNING, above ${WARN_ABOVE * 100}% of the limit; ${alarm === null ? 'a warning is already' : 'warning now'} in wololo queue list`);
}

if (isMain(import.meta.url)) main();
