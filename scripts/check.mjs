#!/usr/bin/env node
/**
 * npm run -s check -- <name> [flags]
 *
 * Runs the check that scripts/checks.d/<name>.json registers (format: the
 * README there), with its own flags first and then the given ones, as if its
 * script had been started itself.
 *
 * Exits as the check does; 1 for no name or an unknown one, naming them all.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMain } from './is-main.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REGISTRY = 'scripts/checks.d';
const KEYS = ['run', 'args', 'about'];

/** The names registered, sorted. */
export function checkNames(root = ROOT) {
  return readdirSync(join(root, REGISTRY))
    .flatMap((f) => /^(.+)\.json$/.exec(f)?.[1] ?? [])
    .sort();
}

/** What is wrong with a registered entry, or null. */
function problemOf(entry, root) {
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return 'is not an object';
  const unknown = Object.keys(entry).find((key) => !KEYS.includes(key));
  if (unknown) return `has an unknown key "${unknown}"`;
  const { run, args = [], about } = entry;
  if (typeof run !== 'string' || !/^scripts\/[\w-]+\.(mjs|js|mts)$/.test(run)) return '"run" is no script in scripts/';
  if (!existsSync(join(root, run))) return `runs ${run}, which does not exist`;
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) return '"args" is no list of strings';
  if (typeof about !== 'string' || !about.trim()) return '"about" does not say what it proves';
  return null;
}

/** The check registered as `name`: its script file, its own flags and what it proves. */
export function readCheck(name, root = ROOT) {
  const names = checkNames(root);
  if (!names.includes(name)) throw new Error(`no check "${name}"; there are: ${names.join(', ')}`);
  const path = `${REGISTRY}/${name}.json`;
  let entry;
  try {
    entry = JSON.parse(readFileSync(join(root, path), 'utf8'));
  } catch (err) {
    throw new Error(`${path}: ${err.message}`);
  }
  const problem = problemOf(entry, root);
  if (problem) throw new Error(`${path} ${problem}`);
  return { name, file: join(root, entry.run), args: entry.args ?? [], about: entry.about };
}

/** A line for each check registered: its name and what it proves. */
export function checkLines() {
  return checkNames().map((name) => `  ${name}: ${readCheck(name).about}`);
}

async function main([name, ...flags]) {
  if (!name) throw new Error(`name a check: npm run -s check -- <name> [flags]\n${checkLines().join('\n')}`);
  const { file, args } = readCheck(name);
  process.argv = [process.argv[0], file, ...args, ...flags];
  await import(pathToFileURL(file).href);
}

if (isMain(import.meta.url)) {
  await main(process.argv.slice(2)).catch((err) => {
    console.error(`check: ${err.message}`);
    process.exitCode = 1;
  });
}
