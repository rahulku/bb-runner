# Cargo version-label investigation

## Conclusion

The previously reported `libgit2-sys` wrapper-version mismatch was a review
interpretation error, not established evidence of a source/build discrepancy.
This resolves that specific mismatch only; it does not certify the complete
binary composition, licensing compliance or security of the images.

## Evidence chain

1. Retained runtime evidence reports Cargo commit
   `514c56dd7321eecbfdcf9b6479519cf4edfab906` and
   `libgit2: 1.9.6 (sys:0.21.0 vendored)`.
2. The checksum-verified Cargo source archive for that commit has SHA-256
   `8ba410bbc305476d9586bbe0ae6a1b13f11c7dd1fda70a3e5512c9b430f3b2cc`.
   In `src/bin/cargo/cli.rs`, `add_libgit2` formats the `sys:` field using
   `git2::Version::get().crate_version()`.
3. That source's root Cargo.lock selects `git2 0.21.0`, with registry checksum
   `ddddbf932745a6be37109b6112d3ee09696106f848449069d3a57bba937ab82e`,
   depending on `libgit2-sys 0.18.7+1.9.6`.
4. The registry archive at
   https://static.crates.io/crates/git2/git2-0.21.0.crate
   was fetched as source data and verified against that lock checksum.
   Its `src/version.rs`, lines 42–45, implements `crate_version()` with
   `env!("CARGO_PKG_VERSION")`. Despite its comment describing libgit2-sys,
   this macro is compiled in the **git2** crate and returns its package version.

Therefore the observed `0.21.0` agrees with the source lock's **git2**
version. Comparing it with the different **libgit2-sys** package version
created the false mismatch.

## Effect on existing material

The previous collector treated the runtime field as `libgit2SysVersion`
and compared it directly with libgit2-sys. Its resulting
`source-lock-wrapper-version-mismatch` qualification is superseded by this
investigation. The same specific mismatch statement in the existing review
receipt, documentation and staged release material should be corrected before
those documents are used for publication.

The initial investigation did not change the collector or archives. Subsequent
owner-approved corrections update the collector, regenerate review material
and stage corrected draft assets. Original receipts and uploaded archives
remain historical evidence, explicitly superseded for current review.
No images are rebuilt, approval flags changed or images/releases published.

## Still not established

- Exact complete binary link composition, build flags and downstream patches.
- Whether all applicable redistribution/relinking obligations are satisfied.
- Security disposition for the exact candidate that will be published.
- Correspondence of an eventual fresh build to the earlier reviewed candidate.
