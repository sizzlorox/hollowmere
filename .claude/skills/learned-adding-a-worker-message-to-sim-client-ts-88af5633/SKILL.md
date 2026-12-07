---
name: learned-adding-a-worker-message-to-sim-client-ts-88af5633
description: Adding a worker message to sim-client.ts (learned by wololo from repeated agent work)
disable-model-invocation: true
---

# Adding a worker message to sim-client.ts

sim-client.ts is the renderer side of the sim worker protocol. Read the WorkerMessage union (top of file) and the onMessage switch before editing; they must stay in sync.

Adding a worker reply:
1. Add a `{ type: '<x>Result'; ... }` member to the WorkerMessage union.
2. Add a `case '<x>Result':` to onMessage. Without it the default branch only logs 'unknown reply'.
3. Store the payload in a cache variable and expose it through a getter in the `bindings` object.
4. Per-entity data: use requestDetail (throttled by DETAIL_REFRESH_MS / OVERLAY_REFRESH_MS) with a Map cache. Clear that Map in the initResult case.
5. Observer data refreshed on start belongs in refreshObserverCaches.

Requests: fire-and-forget uses worker.postMessage({ kind, id: ++nextMessageId }). Awaited calls use request<T>(kind, payload), which must be settled by a reply with the same id (see saveResult/loadResult/error).

Pitfalls: the tick message in loop() has no id; do not copy that shape. Also confirm src/worker/index.ts handles the new kind.

Verify: run `wololo check`, then `wololo verify`, before task done.
