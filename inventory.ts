import { z } from "zod";
const names = z.record(z.string(), z.array(z.string().min(1).max(1024)));
const listing = z.object({
  "file-version": z.literal("0.1"), "kani-version": z.literal("0.68.0"),
  "standard-harnesses": names, "contract-harnesses": names,
  totals: z.object({ "standard-harnesses": z.number().int().min(0), "contract-harnesses": z.number().int().min(0) }),
});
export const NativeInventorySchema = z.object({
  crate: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), manual: listing, all: listing,
});
