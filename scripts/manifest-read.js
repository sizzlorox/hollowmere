/**
 * manifest-read.js: read assets/manifest.json plus every fragment in
 * assets/manifest.d/*.json under a root and compose them (manifest-compose.js).
 * Errors (unreadable files, bad JSON, registry conflicts) are returned, not
 * thrown, so the validator can report them all.
 */
import fs from 'node:fs';
import path from 'node:path';
import { FRAGMENT_DIR, composeManifest } from './manifest-compose.js';

/** @returns {{ manifest: object | null, sources: Record<string, string>, errors: string[] }} */
export function readManifest(root) {
  const manifestPath = path.join(root, 'assets', 'manifest.json');
  let rootManifest;
  try {
    rootManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return { manifest: null, sources: {}, errors: [`cannot read ${manifestPath}: ${e.message}`] };
  }
  if (rootManifest === null || typeof rootManifest !== 'object' || Array.isArray(rootManifest)) {
    return { manifest: null, sources: {}, errors: ['manifest must be a JSON object'] };
  }

  const errors = [];
  const fragments = [];
  const dir = path.join(root, ...FRAGMENT_DIR.split('/'));
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
  for (const name of names) {
    try {
      fragments.push({ name, data: JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')) });
    } catch (e) {
      errors.push(`${FRAGMENT_DIR}/${name}: cannot read: ${e.message}`);
    }
  }
  const composed = composeManifest(rootManifest, fragments);
  return { ...composed, errors: [...errors, ...composed.errors] };
}
