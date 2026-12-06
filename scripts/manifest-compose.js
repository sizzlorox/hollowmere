/**
 * manifest-compose.js: the art manifest registry, shared by the renderer
 * (src/renderer/art.ts) and the provenance gate (validate-manifest.js).
 *
 * assets/manifest.json holds only the shared conventions: version, style
 * lock and seasons. Every piece of art registers its entries in its own
 * fragment, assets/manifest.d/<piece>.json, shaped { "assets": { key: entry } }.
 * Adding art means adding (or editing) a fragment, never manifest.json.
 *
 * Pure: no I/O, so the browser bundle can import it. Fragments compose in
 * name order, so the result does not depend on directory listing order.
 */

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The directory, relative to the repo root, that holds the fragments. */
export const FRAGMENT_DIR = 'assets/manifest.d';

/**
 * Compose the root manifest with its fragments.
 * @param {unknown} root parsed assets/manifest.json
 * @param {{ name: string, data: unknown }[]} fragments parsed fragment files
 * @returns {{ manifest: object, sources: Record<string, string>, errors: string[] }}
 */
export function composeManifest(root, fragments) {
  const errors = [];
  const assets = {};
  const sources = {};
  const base = isObject(root) ? root : {};
  if (isObject(root) && 'assets' in root) {
    errors.push(`manifest.json must not hold assets: register them in a ${FRAGMENT_DIR}/<piece>.json fragment`);
  }
  const sorted = [...fragments].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const { name, data } of sorted) {
    const where = `${FRAGMENT_DIR}/${name}`;
    if (!isObject(data) || !isObject(data.assets)) {
      errors.push(`${where}: a fragment must be { "assets": { "<key>": <entry> } }`);
      continue;
    }
    const extra = Object.keys(data).filter((k) => k !== 'assets');
    if (extra.length > 0) {
      errors.push(`${where}: unknown top-level key(s) ${extra.join(', ')} (a fragment holds only "assets")`);
      continue;
    }
    for (const [key, entry] of Object.entries(data.assets)) {
      if (key in sources) {
        errors.push(`assets["${key}"] is registered by both ${sources[key]} and ${name}: keep one`);
        continue;
      }
      assets[key] = entry;
      sources[key] = name;
    }
  }
  const { assets: _ignored, ...conventions } = base;
  return { manifest: { ...conventions, assets }, sources, errors };
}
