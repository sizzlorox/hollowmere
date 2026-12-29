/**
 * Whether the module at `moduleUrl` is the script Node was started with. Both
 * paths are resolved to the real file first: Node follows links for
 * import.meta.url and not for process.argv[1], so a script started through a
 * junction or symlink would otherwise do nothing and exit 0.
 */
import { realpathSync } from 'node:fs';
import { basename } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isMain(moduleUrl) {
  const started = process.argv[1];
  if (!started) return false;
  try {
    return realpathSync.native(started) === realpathSync.native(fileURLToPath(moduleUrl));
  } catch {
    return false; // argv[1] names no file: node -e, a REPL
  }
}

/** Run the module at `moduleUrl` when it is the script Node was started with:
 *  `run` gets the command line's flags, and what it throws is printed under
 *  the script's name and makes the process exit 1. */
export async function runAsScript(moduleUrl, run) {
  if (!isMain(moduleUrl)) return;
  try {
    await run(process.argv.slice(2));
  } catch (err) {
    console.error(`${basename(fileURLToPath(moduleUrl), '.mjs')}: ${reasonOf(err)}`);
    process.exitCode = 1;
  }
}

/** What a thrown value says: a plain Error is a verdict and its message is
 *  enough, any other kind (a TypeError, a Playwright timeout) needs its place. */
export function reasonOf(err) {
  if (!(err instanceof Error)) return String(err);
  return err.name === 'Error' ? err.message : (err.stack ?? err.message);
}
