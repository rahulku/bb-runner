# Native function input environments

The API launcher and standalone entrypoint use the same script (checked by
`test:cbmc-worker`). Each selected translation unit is compiled separately.
Function identifiers come from goto-inspect, including full C++ signatures.
Only definitions located in the selected source file are selected, not system
header functions. Inline header-only entry points and unsupported builds need
explicit configuration; this is not a whole-repository build model.

For each target, `goto-harness --harness-type call-function` creates a fresh
`__bugsbuddy_entry` environment in a goto binary. Pointers may be null starting
at depth 0 and object trees stop at depth 2; generated arrays have 1–8 elements.
No pointer/length associations, alias relationships or application invariants
are guessed. Globals retain their initializers (no `--nondet-globals`).
This models an initial call, not all possible reachable global states.

CBMC checks bounds, pointers, signed overflow and assertions with an unwind bound
of 8 and unwinding assertions enabled. An unwind failure is an incomplete bound,
not evidence of a memory-safety bug. Each harness-generation and verification
command uses the remaining global five-minute analysis allowance. There are no
independent stage allocations or automatic extensions.
A target whose environment cannot be built is explicitly unverified. No fallback
to raw/uninitialized pointer arguments is allowed.

New run details explain the configured model and caution that invalid calling
environments can produce failures. Findings carry that precondition warning too.
The model is not a discovered/approved behavioral contract. Retained traces only
show tool-emitted values, without inventing function inputs from assignments.

Tests:

```sh
pnpm --filter @workspace/api-server test:cbmc-worker
pnpm --filter @workspace/api-server test:native-harnesses
```

The second command needs both pinned worker images available locally.
