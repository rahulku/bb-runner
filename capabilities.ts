import { AsyncLocalStorage } from "node:async_hooks";
import type { capture } from "./runtime";
/** Trusted in-process host adapter. Never deserialize this from a runner request.
 * Public requests are separately validated by RunnerRequestSchema. */
export type NativeExecutionAdapter = { capture: typeof capture };
const execution = new AsyncLocalStorage<NativeExecutionAdapter>();
export const nativeExecutionAdapter = () => execution.getStore();
export function withNativeExecution<T>(adapter: NativeExecutionAdapter | undefined, work: () => Promise<T>) {
  return adapter ? execution.run(adapter, work) : work();
}
