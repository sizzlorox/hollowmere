#!/usr/bin/env node
/**
 * npm run audit-provenance [-- --transcripts <dir>] [--project v-sim-v2]
 *
 * Is every piece of art in the manifest a real PixelLab generation?
 *   1. Every manifest entry's pixellab.id (and the style reference's) must
 *      appear in the art budget ledger (docs/devlog/art-budget.md) or inside a
 *      PixelLab tool call/result of a session transcript (scripts/provenance.js).
 *   2. `npm run validate-art` must pass.
 *
 * Transcripts: every *.jsonl under the Claude Code projects folder
 * (~/.claude/projects, or --transcripts) whose directory name contains the
 * --project tag (default v-sim-v2, the worktrees of this repo). Without any
 * transcripts only the ledger counts, and ids it does not name fail.
 *
 * Exits 0 when both checks pass, 1 otherwise.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readManifest } from './manifest-read.js';
import { auditProvenance, pixellabIdsInTranscript } from './provenance.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LEDGER = join(ROOT, 'docs', 'devlog', 'art-budget.md');

function parse(argv) {
  const opts = { transcripts: join(homedir(), '.claude', 'projects'), project: 'v-sim-v2' };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined || value.startsWith('--')) throw new Error(`${flag} needs a value`);
    if (flag === '--transcripts') opts.transcripts = value;
    else if (flag === '--project') opts.project = value;
    else throw new Error(`unknown argument ${flag}; flags: --transcripts <dir> --project <tag>`);
  }
  return opts;
}

/** PixelLab ids in every transcript under dir (in project directories). */
function transcriptIds(dir, project) {
  const ids = new Set();
  let files = 0;
  const walk = (p) => {
    for (const f of readdirSync(p, { withFileTypes: true })) {
      const q = join(p, f.name);
      if (f.isDirectory()) walk(q);
      else if (f.name.endsWith('.jsonl')) {
        files++;
        for (const id of pixellabIdsInTranscript(readFileSync(q, 'utf8'))) ids.add(id);
      }
    }
  };
  if (existsSync(dir)) {
    for (const d of readdirSync(dir, { withFileTypes: true })) {
      if (d.isDirectory() && d.name.includes(project)) walk(join(dir, d.name));
    }
  }
  return { ids, files };
}

function main() {
  let opts;
  try {
    opts = parse(process.argv.slice(2));
  } catch (err) {
    console.error(`audit-provenance: ${err.message}`);
    return 1;
  }
  let ok = true;

  const { manifest, errors } = readManifest(ROOT);
  if (!manifest || errors.length > 0) {
    console.error(`audit-provenance: cannot read the manifest:\n  ${errors.join('\n  ')}`);
    return 1;
  }
  const ledger = readFileSync(LEDGER, 'utf8');
  const { ids, files } = transcriptIds(opts.transcripts, opts.project);
  console.log(
    `audit-provenance: ${files} transcripts under ${opts.transcripts} (*${opts.project}*), ${ids.size} ids in PixelLab calls`,
  );

  const r = auditProvenance({ manifest, ledger, transcriptIds: ids });
  console.log(
    `audit-provenance: ${r.checked} entries: ${r.fromLedger} named in docs/devlog/art-budget.md, ` +
      `${r.fromTranscripts} more found in PixelLab calls, ${r.missing.length} unproven`,
  );
  if (r.missing.length > 0) {
    ok = false;
    for (const m of r.missing.slice(0, 50))
      console.error(`  UNPROVEN ${m.key}: pixellab.id ${m.id ?? '(none)'} (${m.tool ?? 'no tool'})`);
    if (r.missing.length > 50) console.error(`  ... and ${r.missing.length - 50} more`);
  }

  const validate = spawnSync(process.execPath, [join(ROOT, 'scripts', 'validate-manifest.js')], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const tail = `${validate.stdout}${validate.stderr}`.trim().split('\n').slice(-3).join('\n  ');
  if (validate.status === 0) console.log(`audit-provenance: validate-art passed\n  ${tail}`);
  else {
    ok = false;
    console.error(`audit-provenance: validate-art failed (exit ${validate.status})\n  ${tail}`);
  }

  console.log(ok ? 'audit-provenance: PASS' : 'audit-provenance: FAIL');
  return ok ? 0 : 1;
}

process.exitCode = main();
