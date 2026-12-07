/** Local build destinations, shared by setup, CLI and hosted adapters.
 * These are local tags, not published release identities. Execution resolves
 * them to an installed image ID before starting a container.
 */
export const LOCAL_WORKER_IMAGES = {
  kani: "bugsbuddy/kani-worker:security-20261206",
  cbmc: "bugsbuddy/cbmc-worker:security-20261206",
} as const;

export type WorkerTool = keyof typeof LOCAL_WORKER_IMAGES;

export function workerImages(env: NodeJS.ProcessEnv = process.env) {
  return {
    kani: env.KANI_WORKER_IMAGE || env.SABKAPROOF_RUNNER_IMAGE || LOCAL_WORKER_IMAGES.kani,
    cbmc: env.CBMC_WORKER_IMAGE || LOCAL_WORKER_IMAGES.cbmc,
  };
}
