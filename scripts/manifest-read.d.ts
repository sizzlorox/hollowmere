// Hand-written typings for ./manifest-read.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
import type { ComposedManifest } from './manifest-compose.js';

export interface ReadManifest extends Omit<ComposedManifest, 'manifest'> {
  manifest: ComposedManifest['manifest'] | null; // null when manifest.json itself is unreadable
}

export function readManifest(root: string): ReadManifest;
