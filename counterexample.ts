import { XMLParser, XMLValidator } from "fast-xml-parser";
import type { Counterexample, CounterexampleStep } from "./types";

const MAX_STEPS = 200;
const MAX_VALUE = 8000;
const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  htmlEntities: true,
});

// Do not resolve user-controlled DTDs/entities. Parsing is limited to isolated,
// validated elements, never a whole mixed stdout/stderr stream.
export function xmlElement(source: string): any | undefined {
  if (/<!DOCTYPE|<!ENTITY/i.test(source) || XMLValidator.validate(source) !== true) return undefined;
  try { return xml.parse(source); } catch { return undefined; }
}

export function text(value: any): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value && typeof value === "object") return text(value["#text"]);
  return undefined;
}

export function unavailableTrace(reason = "The verifier did not emit a usable counterexample for this property."): Counterexample {
  return { status: "unavailable", reason, inputs: [], steps: [] };
}

function location(node: any): Partial<CounterexampleStep> {
  if (!node || typeof node !== "object") return {};
  const line = text(node["@line"]);
  return {
    ...(text(node["@file"]) !== undefined ? { filePath: text(node["@file"])!.replace(/^\/(?:source|workspace)\//, "") } : {}),
    ...(line && /^\d+$/.test(line) ? { lineNumber: Number(line) } : {}),
    ...(text(node["@function"]) !== undefined ? { functionName: text(node["@function"]) } : {}),
  };
}

function xmlStep(kind: CounterexampleStep["kind"], node: any): CounterexampleStep {
  const name = kind === "input" ? text(node.input_id) ?? text(node["@input_id"])
    : kind === "assignment" ? text(node.full_lhs) ?? text(node.lhs)
      : kind.startsWith("function_") ? text(node.function?.["@display_name"]) ?? text(node.function?.["@identifier"])
        : text(node.output_id);
  const value = text(node.full_lhs_value) ?? text(node.value);
  return {
    kind, ...location(node.location),
    ...(name !== undefined ? { name } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(text(node.full_lhs_type ?? node.type) !== undefined ? { type: text(node.full_lhs_type ?? node.type) } : {}),
    ...(text(node["@reason"]) !== undefined ? { description: text(node["@reason"]) } : {}),
  };
}

export function buildTrace(steps: CounterexampleStep[], complete: boolean, omitted = false): Counterexample {
  let limited = omitted || steps.length > MAX_STEPS;
  const kept = steps.slice(0, MAX_STEPS).map((step) => Object.fromEntries(
    Object.entries(step).map(([key, value]) => {
      if (typeof value === "string" && value.length > MAX_VALUE) {
        limited = true;
        return [key, value.slice(0, MAX_VALUE) + "… [value truncated]"];
      }
      return [key, value];
    }),
  ) as CounterexampleStep);
  if (!kept.length) return unavailableTrace("A trace was reported, but no supported execution steps could be recovered.");
  const partial = !complete || limited;
  return {
    status: partial ? "partial" : "available",
    reason: partial
      ? "Only the recovered steps are shown. The trace is incomplete, contains unsupported values, or exceeded display limits."
      : "Values and steps below were reported by the verifier; they are not a verified fix or a complete description of all failing inputs.",
    inputs: kept.filter((step) => step.kind === "input" && step.name !== undefined && step.value !== undefined)
      .map((step) => ({ name: step.name!, value: step.value!, ...(step.type !== undefined ? { type: step.type } : {}) })),
    steps: kept,
  };
}

export function parseXmlTrace(source: string): Counterexample {
  const steps: CounterexampleStep[] = [];
  let omitted = false;
  const event = /<(assignment|input|output|function_call|function_return|failure)\b[^>]*(?:\/>|>[\s\S]*?<\/\1>)/g;
  for (const match of source.matchAll(event)) {
    const parsed = xmlElement(match[0]);
    if (!parsed) { omitted = true; continue; }
    const step = xmlStep(match[1] as CounterexampleStep["kind"], parsed[match[1]]);
    const node = parsed[match[1]];
    // Arrays/compound values cannot safely be collapsed to one invented scalar.
    if ((node.value !== undefined || node.full_lhs_value !== undefined) && step.value === undefined) omitted = true;
    steps.push(step);
  }
  // Unknown event types or incomplete XML must not look like a full trace.
  const valid = xmlElement(source);
  const traceNode = valid?.goto_trace;
  if (traceNode && typeof traceNode === "object") {
    const supported = new Set(["assignment", "input", "output", "function_call", "function_return", "failure", "location", "#text"]);
    omitted ||= Object.keys(traceNode).some((key) => !key.startsWith("@") && !supported.has(key));
  }
  return buildTrace(steps, !!valid && steps.some((s) => s.kind === "failure"), omitted);
}

/** Parse only explicit property-scoped text, never nearby unrelated log lines. */
export function parseTextTrace(source: string): Counterexample {
  const steps: CounterexampleStep[] = [];
  let currentLocation: Partial<CounterexampleStep> = {};
  let inTrace = false;
  let failed = false;
  for (const line of source.split(/\r?\n/)) {
    if (/^(?:Counterexample|Trace for property)\b/.test(line.trim())) { inTrace = true; continue; }
    if (!inTrace) continue;
    const state = line.match(/^\s*State\s+\d+\s+file\s+(.+?)\s+line\s+(\d+)(?:\s+function\s+(\S+))?/);
    if (state) {
      currentLocation = { filePath: state[1].replace(/^\/(?:source|workspace)\//, ""), lineNumber: Number(state[2]), ...(state[3] ? { functionName: state[3] } : {}) };
      continue;
    }
    const assignment = line.match(/^\s+([^=\r\n]+?)\s*=\s*(.*)$/);
    if (assignment && !failed) steps.push({ kind: "assignment", name: assignment[1].trim(), value: assignment[2], ...currentLocation });
    if (/^\s*Violated property:/.test(line)) {
      steps.push({ kind: "failure" });
      failed = true;
    }
    if (/^\s*(?:VERIFICATION|SUMMARY:|Checking harness|Check \d+:)/.test(line)) break;
  }
  // Text traces omit machine-readable step kinds and inputs; do not claim full recovery.
  return buildTrace(steps, false);
}

/** CBMC-style JSON trace events, carried by a property-scoped Kani check. */
export function parseJsonTrace(value: unknown): Counterexample {
  if (!Array.isArray(value)) return unavailableTrace("No supported structured trace was emitted for this property.");
  const steps: CounterexampleStep[] = [];
  let omitted = false;
  for (const event of value) {
    if (!event || typeof event !== "object") { omitted = true; continue; }
    const kind = event.stepType;
    if (!["input", "assignment", "output", "function-call", "function-return", "failure"].includes(kind)) {
      omitted = true;
      continue;
    }
    const name = event.lhs ?? event.inputID ?? event.outputID ?? event.function?.displayName;
    const rawValue = event.value;
    // JSON numeric values may already have lost precision during JSON.parse.
    // Accept only the string representations emitted by the verifier.
    const rawScalar = rawValue?.data ?? rawValue;
    const scalar = typeof rawScalar === "string" ? rawScalar : undefined;
    if (rawValue !== undefined && scalar === undefined) omitted = true;
    const loc = event.sourceLocation ?? {};
    steps.push({
      kind: kind.replace("-", "_"),
      ...(typeof name === "string" ? { name } : {}),
      ...(scalar !== undefined ? { value: scalar } : {}),
      ...(typeof rawValue?.type === "string" ? { type: rawValue.type } : {}),
      ...(typeof loc.file === "string" ? { filePath: loc.file.replace(/^\/(?:source|workspace)\//, "") } : {}),
      ...(/^\d+$/.test(String(loc.line ?? "")) ? { lineNumber: Number(loc.line) } : {}),
      ...(typeof loc.function === "string" ? { functionName: loc.function } : {}),
      ...(typeof event.reason === "string" ? { description: event.reason } : {}),
    });
  }
  return buildTrace(steps, steps.some((s) => s.kind === "failure"), omitted);
}
