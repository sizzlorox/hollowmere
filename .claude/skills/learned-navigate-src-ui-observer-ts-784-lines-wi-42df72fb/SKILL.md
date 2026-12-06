---
name: learned-navigate-src-ui-observer-ts-784-lines-wi-42df72fb
description: Navigate src/ui/observer.ts (784 lines) without a full read (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Navigate src/ui/observer.ts (784 lines) without a full read

src/ui/observer.ts is 784 lines; agents re-read it whole each time. Map it first, then read only the section you need.

1. Map it: Grep the file with pattern `^export|^  [a-zA-Z]\w*\(` (output_mode content, -n). Key anchors: header doc ~1-20, imports ~22-50, `RegionId` ~51, `ObserverContext` ~68, `ObserverSystem` ~109, `ObserverRegistry` ~116, `registry` ~126 (built-in systems register here), `class ObserverUI` ~464, re-exports at end ~784.
2. Read by range: Read with offset/limit around the anchor (about 80 lines) instead of the whole file.
3. UI behaviour goes in the registry as an ObserverSystem; do not add new behaviour to ObserverUI unless it is state or worker binding. The only god-power surface is debugTriggerFire; everything else is read-only.
4. Line numbers drift; re-grep before editing.
