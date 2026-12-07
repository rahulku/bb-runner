import type { VerificationFunction } from "./verification-types";
import { parseXmlTrace, text, unavailableTrace, xmlElement } from "./counterexample";

function attrs(source: string, element: string): any {
  const header = source.match(new RegExp(`<${element}\\b[^>]*>`))?.[0];
  return header ? xmlElement(header.replace(/\/?>$/, "/>"))?.[element] ?? {} : {};
}

// A trace can pass an instrumentation failure (Kani reachability checks) before
// reaching the actual assertion. Match its terminal failure, not the first one.
function terminalFailure(source: string): string | undefined {
  return [...source.matchAll(/<failure\b[^>]*(?:\/>|>[\s\S]*?<\/failure>)/g)].at(-1)?.[0];
}

/** Each cprover document is one invocation. Property IDs are NOT globally unique. */
export function parseCbmcChecks(output: string): VerificationFunction[] {
  const checks: VerificationFunction[] = [];
  for (const document of output.split(/(?=<cprover(?:\s|>))/)) {
    const docChecks: VerificationFunction[] = [];
    const resultRanges: Array<[number, number]> = [];
    const results = [...document.matchAll(/<result\b[^>]*(?:\/>|>[\s\S]*?(?:<\/result>|(?=<result\b|<\/cprover>|$)))/g)];
    for (const match of results) {
      const source = match[0];
      resultRanges.push([match.index!, match.index! + source.length]);
      const header = attrs(source, "result");
      const parsed = xmlElement(source)?.result;
      const status = (text(header["@status"]) ?? text(parsed?.status) ?? "").toUpperCase();
      if (!status) continue;
      const propertyId = text(header["@property"]) ?? text(parsed?.property);
      const traceSource = source.match(/<goto_trace\b[^>]*>[\s\S]*?(?:<\/goto_trace>|$)/)?.[0];
      const failureSource = traceSource ? terminalFailure(traceSource) : undefined;
      const failure = failureSource ? xmlElement(failureSource)?.failure : undefined;
      // A transport cut inside goto_trace invalidates the enclosing result XML,
      // but its already completed result-level location still has provenance.
      // Never fall back to an assignment's unrelated location.
      const traceStart = source.indexOf("<goto_trace");
      const locationSource = source.slice(0, traceStart === -1 ? source.length : traceStart)
        .match(/<location\b[^>]*\/>/)?.[0];
      const resultLocation = locationSource ? xmlElement(locationSource)?.location : undefined;
      // Use the violated property's location, NOT the first assignment's location.
      const loc = failure?.location ?? parsed?.location ?? resultLocation ?? {};
      const description = text(parsed?.description) ?? text(failure?.["@reason"]) ?? `CBMC property ${propertyId ?? "(unknown ID)"} failed.`;
      const check: VerificationFunction = {
        name: text(loc["@function"]) ?? propertyId?.split(".")[0] ?? "CBMC property",
        filePath: (text(loc["@file"]) ?? "unknown").replace(/^\/(?:source|workspace)\//, ""),
        lineNumber: /^\d+$/.test(text(loc["@line"]) ?? "") ? Number(text(loc["@line"])) : null,
        propertyId,
        status: status === "SUCCESS" ? "verified" : status === "FAILURE" ? "failed" : "skipped",
      };
      if (check.status === "failed") {
        check.finding = { type: findingType(`${propertyId} ${description}`), description };
        const traceProperty = text(failure?.["@property"]);
        check.counterexample = !propertyId
          ? unavailableTrace("The result has no property ID, so a trace cannot be matched safely.")
          : traceProperty && traceProperty !== propertyId
            ? unavailableTrace("The trace identifies a different property and was not attached.")
            : traceSource ? parseXmlTrace(traceSource) : unavailableTrace();
      }
      docChecks.push(check);
    }
    // Some versions emit a trace as a sibling of result. Match by the explicit
    // failure property only, within this document, and reject ambiguous matches.
    for (const match of document.matchAll(/<goto_trace\b[^>]*>[\s\S]*?(?:<\/goto_trace>|$)/g)) {
      if (resultRanges.some(([start, end]) => match.index! >= start && match.index! < end)) continue;
      const failure = terminalFailure(match[0]);
      const property = failure ? text(xmlElement(failure)?.failure?.["@property"]) : undefined;
      if (!property) continue;
      const candidates = docChecks.filter((c) => c.status === "failed" && c.propertyId === property);
      const siblingTraces = [...document.matchAll(/<goto_trace\b[^>]*>[\s\S]*?(?:<\/goto_trace>|$)/g)]
        .filter((t) => !resultRanges.some(([a, b]) => t.index! >= a && t.index! < b))
        .filter((t) => {
          const f = terminalFailure(t[0]);
          return f && text(xmlElement(f)?.failure?.["@property"]) === property;
        });
      if (candidates.length === 1 && siblingTraces.length === 1 && candidates[0].counterexample?.status === "unavailable") {
        candidates[0].counterexample = parseXmlTrace(match[0]);
        const loc = failure ? xmlElement(failure)?.failure?.location : undefined;
        if (candidates[0].filePath === "unknown" && text(loc?.["@file"])) {
          candidates[0].filePath = text(loc["@file"])!.replace(/^\/(?:source|workspace)\//, "");
          candidates[0].name = text(loc["@function"]) ?? candidates[0].name;
          const line = text(loc["@line"]);
          candidates[0].lineNumber = line && /^\d+$/.test(line) ? Number(line) : null;
        }
      }
    }
    checks.push(...docChecks);
  }
  if (!checks.length && /VERIFICATION SUCCESSFUL/i.test(output)) {
    checks.push({ name: "program", filePath: "unknown", lineNumber: null, status: "verified" });
  }
  return checks;
}

function findingType(value: string) {
  const normalized = value.toLowerCase();
  if (normalized.includes("overflow")) return "arithmetic_overflow";
  if (normalized.includes("pointer") || normalized.includes("memory") || normalized.includes("bounds")) return "memory_safety";
  if (normalized.includes("assert")) return "assertion";
  return "other";
}
