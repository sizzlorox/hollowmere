#!/usr/bin/env node
// Runs `npm run check-pace` with any extra flags, keeps the full log in
// out/check-pace.log, prints only the verdict lines and FAIL reasons, and
// exits with check-pace's own status (0 all dates pass, 1 a date failed).
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const extra = process.argv.slice(2);
const args = ['run', 'check-pace', ...(extra.length ? ['--', ...extra] : [])];
const run = spawnSync('npm', args, { shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const log = `${run.stdout ?? ''}${run.stderr ?? ''}`;
mkdirSync('out', { recursive: true });
writeFileSync('out/check-pace.log', log);
const lines = log.split(/\r?\n/);
const verdict = lines.filter((l) => /^check-pace:|^\s+FAIL /.test(l));
console.log(verdict.length ? verdict.join('\n') : lines.slice(-20).join('\n'));
if (run.error) console.error(run.error.message);
process.exit(run.status ?? 1);
