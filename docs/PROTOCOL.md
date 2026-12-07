# Runner protocol and ownership

The host library is a local execution boundary, not an AI analysis engine or
an authenticated web service. A caller grants immutable source snapshots and
approved installed images. It must not map an untrusted source handle or image
choice to arbitrary host resources.

## Public request

```json
{
  "protocol": "bugsbuddy.runner/1",
  "id": "caller-owned-request",
  "source": "authorized-snapshot-handle",
  "operation": "verify",
  "tool": "kani",
  "remainingMs": 300000,
  "expectedImageId": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  "allowNetwork": false
}
```

The repeated `a` image ID is an example, not an installed or released image.

- `verify`: native verification, with original native checks retained.
- `probe`: installed tool version; no source verification.
- `build` / `test`: offline Rust Cargo operations; no native proof verdict.
- `prepare`: explicitly consented Rust dependency resolution, using the existing
  restricted preparation adapter. Original Cargo environment settings are
  replaced by sanitized copies during networked preparation. Work is performed
  on a disposable source copy, with a fresh cache and no compilation. This
  protocol operation retains no reusable vendor bundle; engine compatibility
  adapters handle retained bundles.
- Optional `package`: restricted Cargo package selector. Arbitrary flags,
  executable scripts, host paths and credential fields are rejected.

All operations use the installed immutable local image ID and never pull a tag.
Container verification is offline, non-root, read-only outside constrained
temporary filesystems, with dropped capabilities, no-new-privileges and bounded
CPU, memory, PID count and file descriptors. Preparation alone can use networking
and requires separate consent.

## One analysis clock

`remainingMs` is the caller's remaining global time, at most 300000 ms, not a
fresh allocation for each stage. Callers with multiple operations should use
the same exported `withAnalysisBudget` / `withAnalysisDeadline` context. A
partly spent or expired parent allocation is inherited; a child cannot extend
it. On process boundaries, pass the remaining time from the original deadline.
Do not restart it at five minutes.

The caller can inject a trusted in-process execution adapter for testing or
transport. That capability is not accepted in JSON and must never be exposed as
an arbitrary-shell remote API. Small cleanup allowances do not authorize new
analysis work or retries.

## Response interpretation

The response includes protocol/request identity, actual requested local image
ID, target platform, elapsed time, exit code, captured stdout/stderr,
`termination`, `checks` and `evidenceIncomplete`.

`termination` describes process completion, not whether the source is safe.
A native verifier can exit nonzero **and** retain failed-property evidence.
Inspect `checks` independently; do not discard failures because AI is absent
or execution was incomplete. `checks: null` means the operation was not native
verification. An empty check list does not establish a pass.

`verified`, `failed` and `skipped` are native check outcomes, not whole-crate
safety guarantees or customer risk scores. The AI engine owns property intent,
scheduling and advisory review. The service owns accounts, sharing and durable
evidence storage. Neither is a dependency of this library.

Native failed checks can coexist with `evidenceIncomplete: true`, for example
when output was truncated or a process timed out. Preserve that evidence and
the uncertainty together.
