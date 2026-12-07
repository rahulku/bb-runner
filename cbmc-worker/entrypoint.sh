#!/bin/sh
set -u

goto_cc=${CBMC_GOTO_CC:-/usr/local/bin/goto-cc}
goto_inspect=${CBMC_GOTO_INSPECT:-/usr/local/bin/goto-inspect}
goto_harness=${CBMC_GOTO_HARNESS:-/usr/local/bin/goto-harness}
cbmc=${CBMC_BINARY:-/usr/local/bin/cbmc}
# The parent owns the one global analysis deadline and removes this worker on
# expiry/cancellation. Harness generation and verification have no own timers.
status=0
index=0
incomplete=0
"$cbmc" --version | sed 's/^/BUGSBUDDY_TOOLCHAIN CBMC /'

for source in "$@"; do
  unit="/tmp/sabkaproof-${index}.goto"
  compile_status=0
  "$goto_cc" -DCBMC -c "$source" -o "$unit" || compile_status=$?
  if [ "$compile_status" -ne 0 ]; then
    printf 'BUGSBUDDY_CBMC_TARGET\t%s\t-\tunsupported\tTranslation unit did not compile (exit %s).\n' "$source" "$compile_status"
    if [ "$status" -ne 124 ]; then status="$compile_status"; fi
    index=$((index + 1))
    continue
  fi

  functions=$(
    "$goto_inspect" --show-goto-functions "$unit" |
      awk -v source="$source" '
        /^\^+$/{symbol=""; capture=1; next}
        capture && NF {
          symbol=$0; sub(/^.*\/\* /, "", symbol); sub(/ \*\/.*$/, "", symbol)
          capture=0; next
        }
        symbol != "" && index($0, "file " source " ") {
          if (symbol !~ /^#/) print symbol
          symbol=""
        }'
  )
  if [ -z "$functions" ]; then
    printf 'BUGSBUDDY_CBMC_TARGET\t%s\t-\tunsupported\tNo supported function symbols reported.\n' "$source"
    echo "CBMC found no supported function symbols in $source." >&2
    incomplete=1
  fi
  printf '%s\n' "$functions" >"/tmp/sabkaproof-${index}-functions"
  while IFS= read -r function; do
    [ -n "$function" ] || continue
    printf 'BUGSBUDDY_CBMC_TARGET\t%s\t%s\tunknown\tSelected; verification has not completed.\n' "$source" "$function"
    # Retain each invocation's property namespace; never combine generated
    # environments or silently fall back to unconstrained pointer parameters.
    harness="/tmp/sabkaproof-${index}-harness.goto"
    harness_status=0
    "$goto_harness" "$unit" "$harness" \
      --harness-type call-function --harness-function-name __bugsbuddy_entry \
      --function "$function" --min-null-tree-depth 0 \
      --max-nondet-tree-depth 2 --min-array-size 1 --max-array-size 8 ||
      harness_status=$?
    if [ "$harness_status" -ne 0 ]; then
      printf 'BUGSBUDDY_CBMC_TARGET\t%s\t%s\tskipped\tHarness generation failed (exit %s); target unverified.\n' "$source" "$function" "$harness_status"
      echo "CBMC harness generation failed: $function (exit $harness_status); no verification was performed for this target." >&2
      incomplete=1
      if [ "$harness_status" -eq 124 ]; then
        echo "CBMC function timeout: $function (harness generation)" >&2
        status=124
      fi
      continue
    fi
    function_status=0
    "$cbmc" \
      --object-bits 10 --function __bugsbuddy_entry --unwind 8 --unwinding-assertions \
      --bounds-check --pointer-check --signed-overflow-check \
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
    printf 'BUGSBUDDY_CBMC_TARGET\t%s\t%s\t%s\tCBMC exit %s; environment depth 2, arrays 1-8, unwind 8.\n' "$source" "$function" "$target_status" "$function_status"
    if [ "$function_status" -ne 0 ] && [ "$status" -ne 124 ]; then
      status="$function_status"
    fi
  done <"/tmp/sabkaproof-${index}-functions"
  index=$((index + 1))
done

# A passed target cannot hide a target whose environment could not be built.
if [ "$incomplete" -ne 0 ] && [ "$status" -eq 0 ]; then
  status=2
fi
exit "$status"