// Runs tests/perf.test.ts alone and prints a one-line verdict with the CPU time.
import { spawnSync } from 'node:child_process';

const r = spawnSync('npx vitest run tests/perf.test.ts', { shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const out = (r.stdout || '') + (r.stderr || '');
const m = out.match(/perf: .*? cpu ([\d.]+) s/);
const budget = 10;
const passed = r.status === 0;

if (m === null) {
  console.log('perf: NO RESULT (no cpu line printed), exit ' + r.status);
} else {
  const cpu = Number(m[1]);
  console.log(`perf: ${passed ? 'PASS' : 'FAIL'} cpu ${cpu.toFixed(2)} s of ${budget} s budget (exit ${r.status})`);
}
if (!passed) {
  console.log(out.split(/\r?\n/).slice(-25).join('\n'));
}
process.exitCode = passed ? 0 : 1;
