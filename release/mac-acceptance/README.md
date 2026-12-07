# Private Apple Silicon acceptance bundle

This is an owner-only test handoff, not a published runner release. It includes
the actual packaged CLI, JavaScript runner adapters, worker Dockerfiles, and
tiny owned fixtures. Node.js 22+ and Docker Desktop are required. No pnpm,
project checkout, npm install, login, or service connection is needed.

## On the Mac

1. Open Docker Desktop and wait for it to be running. Enable amd64 emulation
   (Rosetta where offered). Docker needs at least 2 CPUs and more than 4 GiB RAM.
2. Extract `bugsbuddy-mac-checks.zip` using Finder. Open Terminal, type `cd `
   (including the space), drag the extracted `bugsbuddy-mac-checks` folder
   into Terminal, and press Return.
3. Run:

   ```sh
   node run-mac-checks.mjs
   ```

Initial worker builds download base images and toolchains and can take tens
of minutes and several GB of disk. Each worker build has the existing
30-minute limit; an emulation timeout is a failed check, not acceptance.
The bundle uses dedicated local image tags and retains those images. It
does not delete other images or containers.

After building, all worker executions require `--pull=never` and
`--network=none`. A Docker audit records calls and rejects pulls, builds
outside the explicit build phase, or launches without these restrictions.
Only tiny owned Rust/C/C++ fixtures are run. No public crates, AI calls,
account login, or report uploads are involved.

The run checks packaged CLI doctor (including missing-image refusal),
read-only mounted-source access, scoped/manual Rust and C/C++ compatibility,
native pass/failure evidence, isolation, timeout cleanup, and the inherited
global deadline. The offline deadline checks are recorded separately from
the real Docker deadline probe; neither substitutes for native execution.

## Share results, not claims

The script writes `mac-results.tgz` next to itself, even if a step fails.
Review it before sharing: logs can include your local temporary paths and
Docker build diagnostics. It contains only this run's `results` directory,
not your home directory, Docker credentials, or unrelated project files.
Share that archive for review. A successful summary is still subject to
review of the native evidence; preparing this bundle does not establish
Apple Silicon acceptance.

To retry, extract a fresh copy of the bundle into a different folder.
The script refuses to overwrite an existing results folder. Do not change
the fixture timeouts or worker sources to obtain a green result.

## Rebuild the bundle in the project workspace

```sh
node lib/native-runner/scripts/build-mac-acceptance.mjs generated-artifacts/mac-hardened/bugsbuddy-mac-checks.zip
```

This bundles the existing JavaScript dependencies in the build environment,
so the Mac needs no package installation. A manifest records SHA-256 hashes
of every payload file, the packaged CLI archive and the source revision.
The command above creates a fresh hardened-image handoff without replacing the
historical archive alongside this README. Keep the historical archive unchanged:
its fingerprint belongs to the earlier receipts. Intermediate builds and new
handoffs remain in `generated-artifacts/`. Neither a prepared bundle nor the
older Mac acceptance establishes acceptance of the changed hardened images.
