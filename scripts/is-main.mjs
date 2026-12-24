/**
 * Whether the module at `moduleUrl` is the script Node was started with. Both
 * paths are resolved to the real file first: Node follows links for
 * import.meta.url and not for process.argv[1], so a script started through a
 * junction or symlink would otherwise do nothing and exit 0.
 */
import { realpathSync } from 'node:fs';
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
