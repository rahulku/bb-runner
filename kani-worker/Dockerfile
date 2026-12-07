# Setup/downloads stay in the builder: its unused compiler and buildpack
# packages (including ImageMagick) must not enter the execution image.
FROM rust:1.85-bookworm@sha256:e51d0265072d2d9d5d320f6a44dde6b9ef13653b035098febd68cce8fa7c0bc4 AS builder

ARG KANI_VERSION=0.68.0
ARG RUST_NIGHTLY=nightly-2026-08-21
LABEL org.opencontainers.image.title="SabkaProof Kani worker"
LABEL org.opencontainers.image.description="Pinned, isolated Rust/Kani verification runtime"
LABEL sabkaproof.rust-nightly="${RUST_NIGHTLY}"
LABEL sabkaproof.kani-version="${KANI_VERSION}"
LABEL sabkaproof.evidence-format="cbmc-xml-trace"

RUN rustup toolchain install "${RUST_NIGHTLY}" --profile minimal --no-self-update \
    && rustup default "${RUST_NIGHTLY}" \
    && cargo install --locked kani-verifier --version "${KANI_VERSION}"

RUN useradd --uid 1000 --create-home --shell /usr/sbin/nologin kani

USER kani
WORKDIR /workspace
RUN cargo kani setup

USER root
# Exact compiler-side generic generator, not the library's dummy intrinsic.
# This revision is the Kani 0.68.0 release used above. Changing Kani requires
# updating this revision too; both bytes and revision become part of image ID.
RUN test "${KANI_VERSION}" = "0.68.0" \
    && mkdir -p /opt/bugsbuddy-harness \
    && curl --fail --location --retry 3 https://raw.githubusercontent.com/model-checking/kani/0d2328a93f0e0ff66132d6bfa1a7d884877cf862/kani-compiler/src/kani_middle/transform/automatic.rs -o /opt/bugsbuddy-harness/automatic.rs \
    && printf '%s\n' 0d2328a93f0e0ff66132d6bfa1a7d884877cf862 > /opt/bugsbuddy-harness/revision \
    && chmod -R a-w /opt/bugsbuddy-harness
# Apply permissions before COPY, not in a runtime layer that duplicates the
# entire compiler/verifier payload. Keep rustup's preinstalled update hashes.
RUN rm -f /usr/local/cargo/bin/rustup-init \
    && chmod -R a-w /usr/local/rustup /usr/local/cargo /home/kani/.kani

# Keep Debian's ABI compatible with the retained compiler/verifier binaries.
# Pin the base identity, but apply available security updates at build time.
# gcc/g++/make/pkg-config/headers support legitimate Cargo build scripts;
# git and certificates support explicitly consented dependency preparation.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
ARG KANI_VERSION=0.68.0
ARG RUST_NIGHTLY=nightly-2026-08-21
LABEL org.opencontainers.image.title="BugsBuddy Kani worker" \
    org.opencontainers.image.description="Pinned, isolated Rust/Kani verification runtime" \
    sabkaproof.rust-nightly="${RUST_NIGHTLY}" \
    sabkaproof.kani-version="${KANI_VERSION}" \
    sabkaproof.evidence-format="cbmc-xml-trace"
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade -y \
    && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates gcc g++ make pkg-config libc6-dev libssl-dev zlib1g-dev git jq \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --uid 1000 --create-home --shell /usr/sbin/nologin kani
COPY --from=builder /usr/local/cargo/bin/ /usr/local/cargo/bin/
COPY --from=builder /usr/local/rustup/settings.toml /usr/local/rustup/settings.toml
COPY --from=builder /usr/local/rustup/update-hashes/ /usr/local/rustup/update-hashes/
COPY --from=builder /usr/local/rustup/toolchains/${RUST_NIGHTLY}-x86_64-unknown-linux-gnu/ /usr/local/rustup/toolchains/${RUST_NIGHTLY}-x86_64-unknown-linux-gnu/
COPY --from=builder --chown=1000:1000 /home/kani/.kani/ /home/kani/.kani/
COPY --from=builder /opt/bugsbuddy-harness/ /opt/bugsbuddy-harness/
# Retain the installed CLI's lockfile for advisory inventory without shipping
# the whole build registry. This does not inventory the downloaded solver or
# compiler bundle; those remain an explicit supplemental-review requirement.
COPY --from=builder /usr/local/cargo/registry/src/index.crates.io-*/kani-verifier-${KANI_VERSION}/Cargo.lock /opt/bugsbuddy-toolchain-inventory/kani-cli/Cargo.lock
COPY entrypoint.sh /usr/local/bin/sabkaproof-kani-worker
RUN chmod 0555 /usr/local/bin/sabkaproof-kani-worker

ENV PATH="/usr/local/cargo/bin:${PATH}" \
    RUSTUP_HOME=/usr/local/rustup \
    HOME=/home/kani \
    CARGO_HOME=/tmp/cargo \
    CARGO_TARGET_DIR=/workspace/.cargo-target \
    CARGO_NET_OFFLINE=true \
    CARGO_TERM_COLOR=never \
    RUST_BACKTRACE=1

USER kani
WORKDIR /workspace
ENTRYPOINT ["/usr/local/bin/sabkaproof-kani-worker"]