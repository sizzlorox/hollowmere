# Art manifest fragments

`assets/manifest.json` holds only the shared conventions: version, style lock
(palette + reference) and seasons. Every piece of art registers its entries in
its own fragment here, one file per piece:

```json
{ "assets": { "<game id>": { "file": "...", "anchor": [x, y], "frameData": {...}, "pixellab": {...} } } }
```

- Add art by adding (or editing) your own fragment, e.g. `trees.json`,
  `animals.json`. Never edit `manifest.json` or another step's fragment.
- A key registered by two fragments, `assets` in `manifest.json`, or a fragment
  with any top-level key other than `assets` fails `npm run validate-art`
  and makes the renderer's `loadManifest()` throw.
- The renderer bundles every `*.json` here (`src/renderer/manifest-fragments.ts`);
  the gate reads them with `scripts/manifest-read.js`. Both compose with
  `scripts/manifest-compose.js`.
