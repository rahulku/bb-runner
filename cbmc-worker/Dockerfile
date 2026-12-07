FROM diffblue/cbmc@sha256:5289f91abddb700d2e4c614018032d078b15aff297328b1a3ae14f73a53efa28 AS verifier

# Match the upstream Ubuntu ABI; retain the exact verifier binaries but not
# unrelated Java/experimental executables or the upstream build environment.
FROM ubuntu:24.04@sha256:168a88cc61bdd95c8f871e3903d4e0a525e340c2b28a70dadd6d1503ecc7c391

RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      gcc \
      g++ \
      libc6-dev \
    && rm -rf /var/lib/apt/lists/*

ENV PATH="/usr/local/bin:${PATH}"

COPY --from=verifier /usr/local/bin/cbmc /usr/local/bin/goto-cc /usr/local/bin/goto-inspect /usr/local/bin/goto-harness /usr/local/bin/
# Retain upstream notice material separately from the current OS package
# database; copying stale package metadata would misrepresent installed code.
COPY --from=verifier /usr/share/doc/ /opt/bugsbuddy-upstream-notices/
COPY entrypoint.sh /usr/local/bin/sabkaproof-cbmc
RUN chmod 0555 /usr/local/bin/sabkaproof-cbmc

WORKDIR /source
