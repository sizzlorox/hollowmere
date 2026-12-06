/// <reference types="vite/client" />
/**
 * Every art-manifest fragment, assets/manifest.d/*.json, bundled at build
 * time. A new art step drops its own fragment file there and it is picked up
 * here with no edit to assets/manifest.json or to this file. Composition and
 * conflict rules live in scripts/manifest-compose.js (shared with the
 * provenance gate, npm run validate-art).
 */
import type { ManifestFragment } from '../../scripts/manifest-compose.js';

const modules = import.meta.glob('/assets/manifest.d/*.json', { eager: true, import: 'default' });

/** The bundled fragments, by file name (order does not matter: compose sorts). */
export function bundledManifestFragments(): ManifestFragment[] {
  return Object.entries(modules).map(([path, data]) => ({ name: path.slice(path.lastIndexOf('/') + 1), data }));
}
