/** Approved published Docker Hub worker images, pinned by immutable index digest.
 * Shared by setup, CLI and hosted adapters. Execution still resolves the
 * installed image ID and enforces --pull=never; only explicit setup pulls.
 */
export const PUBLISHED_WORKER_IMAGES = {
  kani: "docker.io/rahulskumar/bb-kani-worker:0.1.0@sha256:128aad77148eec2b1e26d34c6fafa3eb84a6c380711abac9935cdf441b9cda01",
  cbmc: "docker.io/rahulskumar/bb-cbmc-worker:0.1.0@sha256:217db104dee1a4a208be4de1f30e7ab03e9b53d69b395be1bd92bc2cecc4dd3a",
} as const;

export const LOCAL_WORKER_IMAGES = PUBLISHED_WORKER_IMAGES;

export type WorkerTool = keyof typeof PUBLISHED_WORKER_IMAGES;

export function isBareImageId(reference: string) {
  return /^sha256:[a-f0-9]{64}$/.test(reference);
}

export function isPinnedRegistryImage(reference: string) {
  return !isBareImageId(reference) && /@sha256:[a-f0-9]{64}$/.test(reference);
}

export function workerImages(env: NodeJS.ProcessEnv = process.env) {
  return {
    kani: env.KANI_WORKER_IMAGE || env.SABKAPROOF_RUNNER_IMAGE || PUBLISHED_WORKER_IMAGES.kani,
    cbmc: env.CBMC_WORKER_IMAGE || PUBLISHED_WORKER_IMAGES.cbmc,
  };
}
