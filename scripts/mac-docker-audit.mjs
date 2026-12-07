// Private acceptance-bundle Docker boundary. No daemon or registry credentials.
import { appendFileSync } from "node:fs";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const phase = process.env.BUGSBUDDY_ACCEPTANCE_PHASE;
let rejection = null;
if (args[0] === "pull") rejection = "Explicit image pulls are not part of this acceptance run.";
if (args[0] === "build" && phase !== "build") rejection = "Image builds require the explicit build phase.";
if (args[0] === "run" && (!args.includes("--pull=never") || !args.includes("--network=none")))
  rejection = "Verification must forbid image pulls and container networking.";
appendFileSync(process.env.BUGSBUDDY_DOCKER_AUDIT,
  `${JSON.stringify({ at: new Date().toISOString(), phase, args, rejection })}\n`);
if (rejection) {
  console.error(rejection);
  process.exitCode = 2;
} else {
  const child = spawn(process.env.BUGSBUDDY_REAL_DOCKER, args, { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
  child.on("error", error => { console.error(error.message); process.exitCode = 2; });
  child.on("exit", (code, signal) => { process.exitCode = signal ? 2 : code ?? 2; });
}
