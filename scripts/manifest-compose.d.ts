// Hand-written typings for ./manifest-compose.js: not generated (tsc runs with noEmit). Guarded by tests/repo-hygiene.test.ts.
export const FRAGMENT_DIR: string;

export interface ManifestFragment {
  name: string; // file name inside assets/manifest.d, e.g. 'villager-slice.json'
  data: unknown; // the parsed fragment: { assets: { key: entry } }
}

export interface ComposedManifest {
  // Untyped JSON here; src/renderer/art.ts narrows it to its Manifest type.
  manifest: Record<string, any> & { assets: Record<string, any> };
  sources: Record<string, string>; // asset key -> fragment file name
  errors: string[];
}

export function composeManifest(root: unknown, fragments: ManifestFragment[]): ComposedManifest;
