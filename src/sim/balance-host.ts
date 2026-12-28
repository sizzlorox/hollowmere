import { availableParallelism } from 'node:os';

/** Set by the cloud worker for every job it runs; marks a machine that may use every core. */
export const CLOUD_WORKER_ENV = 'CLOUD_WORKER';

/**
 * Worker threads a balance run may use on this machine. The owner's PC runs
 * one thread and refuses more: multi-core balance runs belong on the cloud
 * worker, which sets CLOUD_WORKER=1 and gets every core by default.
 */
export function balanceJobs(
  requested: number | undefined,
  env: NodeJS.ProcessEnv = process.env,
  cores: number = availableParallelism(),
): number {
  if (env[CLOUD_WORKER_ENV] === '1') return requested ?? cores;
  if (requested === undefined || requested === 1) return 1;
  throw new Error(
    `--jobs ${requested} is refused on this machine: multi-core balance runs go to the cloud worker ` +
      `(cloud-worker skill: cloud-worker.mjs run --repo . --name balance --setup "npm ci" -- npm run balance -- ...). ` +
      `Run here with --jobs 1, or on the worker, which sets ${CLOUD_WORKER_ENV}=1.`,
  );
}
