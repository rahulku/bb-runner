import { spawn } from "node:child_process";
import { ANALYSIS_TIMEOUT_MS, analysisTimeout, withAnalysisBudget } from "./analysis-budget";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { relativePath } from "./paths";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCbmcChecks } from "./cbmc-parser";
import { NATIVE_CBMC_MODEL } from "./native-harness-model";
import { cbmcCoverage } from "./proof-coverage";
import { resolveWorkerImage } from "./worker-image";
import { IMAGES } from "./platform";
export { parseCbmcChecks } from "./cbmc-parser";
import type {
  VerificationOutputListener,
  VerificationResult,
} from "./verification-types";

const CBMC_TIMEOUT_MS = ANALYSIS_TIMEOUT_MS;
const MAX_OUTPUT_BYTES = 2_000_000;
const MAX_CAPTURE_BYTES = 50 * 1024 * 1024;
const MAX_SOURCE_FILES = 500;
const WORKER_RUNTIME = process.env.CBMC_WORKER_RUNTIME || process.env.KANI_WORKER_RUNTIME || "docker";
const WORKER_IMAGE = IMAGES.cbmc;
const RUN_ROOT = path.join(os.tmpdir(), "sabkaproof-runs");
const SOURCE_EXTENSIONS = new Set([".c", ".i", ".cc", ".cpp", ".cxx"]);
const SKIPPED_DIRECTORIES = new Set([".git", "build", "dist", "node_modules", "target", "vendor"]);
// Keep in sync with cbmc-worker/entrypoint.sh (asserted by worker regressions).
export const WORKER_SCRIPT = `#!/bin/sh
set -u

goto_cc=\${CBMC_GOTO_CC:-/usr/local/bin/goto-cc}
goto_inspect=\${CBMC_GOTO_INSPECT:-/usr/local/bin/goto-inspect}
goto_harness=\${CBMC_GOTO_HARNESS:-/usr/local/bin/goto-harness}
cbmc=\${CBMC_BINARY:-/usr/local/bin/cbmc}
# The parent owns the one global analysis deadline and removes this worker on
# expiry/cancellation. Harness generation and verification have no own timers.
status=0
index=0
incomplete=0
"$cbmc" --version | sed 's/^/BUGSBUDDY_TOOLCHAIN CBMC /'

for source in "$@"; do
  unit="/tmp/sabkaproof-\${index}.goto"
  compile_status=0
  "$goto_cc" -DCBMC -c "$source" -o "$unit" || compile_status=$?
  if [ "$compile_status" -ne 0 ]; then
    printf 'BUGSBUDDY_CBMC_TARGET\\t%s\\t-\\tunsupported\\tTranslation unit did not compile (exit %s).\\n' "$source" "$compile_status"
    if [ "$status" -ne 124 ]; then status="$compile_status"; fi
    index=$((index + 1))
    continue
  fi

  functions=$(
    "$goto_inspect" --show-goto-functions "$unit" |
      awk -v source="$source" '
        /^\\^+$/{symbol=""; capture=1; next}
        capture && NF {
          symbol=$0; sub(/^.*\\/\\* /, "", symbol); sub(/ \\*\\/.*$/, "", symbol)
          capture=0; next
        }
        symbol != "" && index($0, "file " source " ") {
          if (symbol !~ /^#/) print symbol
          symbol=""
        }'
  )
  if [ -z "$functions" ]; then
    printf 'BUGSBUDDY_CBMC_TARGET\\t%s\\t-\\tunsupported\\tNo supported function symbols reported.\\n' "$source"
    echo "CBMC found no supported function symbols in $source." >&2
    incomplete=1
  fi
  printf '%s\\n' "$functions" >"/tmp/sabkaproof-\${index}-functions"
  while IFS= read -r function; do
    [ -n "$function" ] || continue
    printf 'BUGSBUDDY_CBMC_TARGET\\t%s\\t%s\\tunknown\\tSelected; verification has not completed.\\n' "$source" "$function"
    # Retain each invocation's property namespace; never combine generated
    # environments or silently fall back to unconstrained pointer parameters.
    harness="/tmp/sabkaproof-\${index}-harness.goto"
    harness_status=0
    "$goto_harness" "$unit" "$harness" \\
      --harness-type call-function --harness-function-name __bugsbuddy_entry \\
      --function "$function" --min-null-tree-depth 0 \\
      --max-nondet-tree-depth 2 --min-array-size 1 --max-array-size 8 ||
      harness_status=$?
    if [ "$harness_status" -ne 0 ]; then
      printf 'BUGSBUDDY_CBMC_TARGET\\t%s\\t%s\\tskipped\\tHarness generation failed (exit %s); target unverified.\\n' "$source" "$function" "$harness_status"
      echo "CBMC harness generation failed: $function (exit $harness_status); no verification was performed for this target." >&2
      incomplete=1
      if [ "$harness_status" -eq 124 ]; then
        echo "CBMC function timeout: $function (harness generation)" >&2
        status=124
      fi
      continue
    fi
    function_status=0
    "$cbmc" \\
      --object-bits 10 --function __bugsbuddy_entry --unwind 8 --unwinding-assertions \\
      --bounds-check --pointer-check --signed-overflow-check \\
      --xml-ui --trace --all-properties "$harness" ||
      function_status=$?
    if [ "$function_status" -eq 124 ]; then
      echo "CBMC function timeout: $function" >&2
    fi
    case "$function_status" in
      0) target_status=verified ;;
      10) target_status=failed ;;
      *) target_status=unknown ;;
    esac
    printf 'BUGSBUDDY_CBMC_TARGET\\t%s\\t%s\\t%s\\tCBMC exit %s; environment depth 2, arrays 1-8, unwind 8.\\n' "$source" "$function" "$target_status" "$function_status"
    if [ "$function_status" -ne 0 ] && [ "$status" -ne 124 ]; then
      status="$function_status"
    fi
  done <"/tmp/sabkaproof-\${index}-functions"
  index=$((index + 1))
done

# A passed target cannot hide a target whose environment could not be built.
if [ "$incomplete" -ne 0 ] && [ "$status" -eq 0 ]; then
  status=2
fi
exit "$status"`;

export function runCbmc(...args: Parameters<typeof runCbmcWithinBudget>) {
  return withAnalysisBudget(() => runCbmcWithinBudget(...args));
}

async function runCbmcWithinBudget(
  repoPath: string,
  onOutput?: VerificationOutputListener,
  reviewed?: { targetFile: string; harness: string; unwind: number; timeoutMs: number },
): Promise<VerificationResult> {
  const startedAt = Date.now();
  const resolvedRepoPath = path.resolve(repoPath);
  const resolvedRunRoot = path.resolve(RUN_ROOT);
  if (!resolvedRepoPath.startsWith(`${resolvedRunRoot}${path.sep}`)) {
    throw new Error("CBMC worker can only run staged source directories.");
  }

  if (reviewed && (!/^[A-Za-z_]\w*$/.test(reviewed.harness) || !Number.isInteger(reviewed.unwind) ||
      reviewed.unwind < 1 || reviewed.unwind > 64 || reviewed.timeoutMs < 1000 || reviewed.timeoutMs > ANALYSIS_TIMEOUT_MS)) {
    throw new Error("Invalid reviewed CBMC target.");
  }
  const sourceFiles = reviewed ? [path.join(resolvedRepoPath, relativePath(reviewed.targetFile))] : await findSourceFiles(resolvedRepoPath);
  if (sourceFiles.length === 0) {
    throw new Error("No C or C++ source files were found for CBMC.");
  }
  const verificationUnits = reviewed ? sourceFiles : await selectVerificationUnits(sourceFiles);

  let stdout = "";
  const model = reviewed ? "Only the named reviewed property harness, with its retained scalar inputs and bounds. No automatic environments." : NATIVE_CBMC_MODEL;
  onOutput?.("stdout", `${model}\n`);
  let stderr = "";
  let timedOut = false;
  let exitCode: number | null = null;
  let signal: string | null = null;
  let spawnError: NodeJS.ErrnoException | undefined;
  const containerName = `bugsbuddy-cbmc-${randomUUID()}`;
  const workerImage = await resolveWorkerImage(WORKER_RUNTIME, WORKER_IMAGE);
  const timeoutMs = analysisTimeout(CBMC_TIMEOUT_MS);
  const workerArgs = [
    "run", "--pull=never", "--platform", "linux/amd64", "--rm", "--name", containerName, "--init", "--network=none", "--read-only",
    "--security-opt=no-new-privileges", "--cap-drop=ALL", "--cpus=2",
    "--memory=4g", "--memory-swap=4g", "--pids-limit=256",
    "--tmpfs", "/tmp:rw,noexec,nosuid,size=512m",
    "--mount", `type=bind,src=${resolvedRepoPath},dst=/source,readonly`,
    ...(reviewed ? ["--user", "1000:1000"] : []),
    "--workdir", "/source", workerImage.invocation,
    ...(reviewed ? [
      "/usr/local/bin/cbmc", "--function", reviewed.harness, "--unwind", String(reviewed.unwind),
      "--unwinding-assertions", "--bounds-check", "--pointer-check", "--signed-overflow-check",
      "--xml-ui", "--trace", "--all-properties",
      ...verificationUnits.map(file => `/source/${path.relative(resolvedRepoPath, file)}`),
    ] : ["/bin/sh", "-eu", "-c", WORKER_SCRIPT, "sabkaproof-cbmc",
      ...verificationUnits.map((file) => `/source/${path.relative(resolvedRepoPath, file)}`)]),
  ];

  try {
    const result = await new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
      const child = spawn(WORKER_RUNTIME, workerArgs, { stdio: ["ignore", "pipe", "pipe"] });
      const timeout = setTimeout(() => {
        timedOut = true;
        void promisify(execFile)(WORKER_RUNTIME, ["rm", "-f", containerName], { timeout: 10000 }).catch(() => undefined);
        child.kill("SIGKILL");
      }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        stdout = appendOutput(stdout, chunk);
        onOutput?.("stdout", chunk);
      });
      child.stderr.on("data", (chunk: string) => {
        stderr = appendOutput(stderr, chunk);
        onOutput?.("stderr", chunk);
      });
      child.once("error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      child.once("close", (code, closeSignal) => {
        clearTimeout(timeout);
        resolve({ code, signal: closeSignal });
      });
    });
    exitCode = result.code;
    signal = result.signal;
  } catch (error) {
    spawnError = error as NodeJS.ErrnoException;
  } finally {
    await promisify(execFile)(WORKER_RUNTIME, ["rm", "-f", containerName], { timeout: 10000 }).catch(() => undefined);
  }

  const selectedFiles = new Set(verificationUnits);
  const proofCoverage = cbmcCoverage(`${stdout}\n${stderr}`, workerImage.recorded,
    sourceFiles.filter(file => !selectedFiles.has(file)).map(file => path.relative(resolvedRepoPath, file)));
  if (workerImage.pinned) proofCoverage.limitations = proofCoverage.limitations.filter(line => !line.startsWith("A worker image reference"));
  const checks = [...parseCbmcChecks(stdout), ...parseCbmcChecks(stderr)];
  stdout = `${model}\n${truncateOutput(stdout)}`;
  stderr = truncateOutput(stderr);
  const verified = checks.filter((check) => check.status === "verified");
  const failed = checks.filter((check) => check.status === "failed");
  for (const check of failed) {
    if (check.finding && !reviewed) {
      check.finding.description = `Under automatically generated inputs; caller preconditions are not inferred. ${check.finding.description}`;
    }
  }
  const skipped = checks.filter((check) => check.status === "skipped");
  const combined = `${stdout}\n${stderr}\n${spawnError?.message ?? ""}`.toLowerCase();
  const outcome =
    timedOut || exitCode === 124 || signal === "SIGTERM" || signal === "SIGKILL"
      ? "timeout"
      : spawnError?.code === "ENOENT" || exitCode === 125 || combined.includes("no such image") || combined.includes("cannot connect to the docker daemon")
        ? "toolchain_error"
        : reviewed && failed.some(check => check.propertyId?.includes(".no-body.") || /no body for callee/i.test(check.finding?.description ?? ""))
          ? "compile_error"
        : failed.length > 0
          ? "verification_failed"
          : verified.length > 0 && exitCode === 0
            ? "success"
            : "compile_error";
  const error =
    outcome === "success"
      ? undefined
      : outcome === "verification_failed"
        ? "CBMC reported failed verification properties."
        : outcome === "timeout"
          ? reviewed ? "CBMC did not finish within this reviewed target's worker budget." : "CBMC did not finish: a target exceeded its 20-second limit or the worker exceeded its 10-minute limit."
          : summarizeOutput(stderr || spawnError?.message || stdout, outcome === "toolchain_error" ? "The CBMC worker could not start." : "CBMC could not compile or verify the source tree.");

  if (reviewed) {
    proofCoverage.targets = [{
      name: reviewed.harness,
      kind: "harness",
      status: outcome === "success" ? "verified" : outcome === "verification_failed" ? "failed" : "unknown",
      detail: `Only the reviewed harness in ${reviewed.targetFile}; no automatic input environment.`,
    }];
    proofCoverage.bounds = [
      `Reviewed loop unwind: ${reviewed.unwind}, with unwinding assertions.`,
      `One shared five-minute analysis deadline; ${timeoutMs / 1000} seconds remained at worker startup.`,
      "Input bounds are defined by the retained reviewed harness; no generated array or pointer-tree bounds apply.",
    ];
    proofCoverage.assumptions = ["Only the retained reviewed harness and its explicit assumptions are checked. No automatic caller preconditions or input environments are added."];
    proofCoverage.limitations = proofCoverage.limitations.filter(line => !line.startsWith("At most 500 source files"));
  }

  return {
    proofCoverage,
    success: outcome === "success",
    outcome,
    verified,
    failed,
    skipped,
    stdout,
    stderr,
    rawOutput: `${stdout}\n${stderr}`.slice(-MAX_OUTPUT_BYTES),
    durationMs: Date.now() - startedAt,
    error,
  };
}

async function findSourceFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string) => {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (files.length >= MAX_SOURCE_FILES) return;
      if (entry.isSymbolicLink()) continue;
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory() && !SKIPPED_DIRECTORIES.has(entry.name)) await visit(entryPath);
      else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) files.push(entryPath);
    }
  };
  await visit(root);
  return files;
}

async function selectVerificationUnits(sourceFiles: string[]) {
  const contractUnits: string[] = [];
  for (const file of sourceFiles) {
    const source = await fs.readFile(file, "utf8").catch(() => "");
    if (
      source.includes("__CPROVER_") ||
      source.includes("__contract__") ||
      /#include\s*[<"][^>"]*cbmc[^>"]*[>"]/i.test(source)
    ) {
      contractUnits.push(file);
    }
  }
  return contractUnits.length > 0 ? contractUnits : sourceFiles;
}

function appendOutput(current: string, chunk: string) {
  const next = current + chunk;
  return next.length <= MAX_CAPTURE_BYTES ? next : next.slice(-MAX_CAPTURE_BYTES);
}

function truncateOutput(value: string) {
  return value.length <= MAX_OUTPUT_BYTES ? value : `[output truncated to ${MAX_OUTPUT_BYTES} bytes]\n${value.slice(-MAX_OUTPUT_BYTES)}`;
}

function summarizeOutput(value: string | undefined, fallback: string) {
  const summary = value?.trim();
  if (!summary) return fallback;
  return summary.length <= 600 ? summary : `…${summary.slice(-599)}`;
}
