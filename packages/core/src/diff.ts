import type { CapabilityEvent, CapabilityKind } from "./events.js";

/** One thing the code does (a host, a variable, a file…) and everyone who did it. */
export interface Capability {
  kind: CapabilityKind;
  target: string;
  sources: CapabilityEvent["source"][];
}

export interface CapabilityDiff {
  /** Happens with the change, never happened before it. */
  added: Capability[];
  /** Happened before the change, no longer happens. */
  removed: Capability[];
}

// Caches and reports that test tools write. The base copy is a fresh checkout while
// yours has been used, so these differ between the two runs for no reason.
const TOOL_OUTPUT =
  /^<root>\/(?:.*\/)?(?:node_modules\/\.(?:cache|vite|vite-temp|vitest)|\.turbo|\.nyc_output|coverage|\.jest-cache|\.eslintcache|tsconfig\.tsbuildinfo)(?:\/|$)/;

/** True for events that are noise when comparing two checkouts. */
export function isToolOutput(event: { kind: string; target: string }): boolean {
  return event.kind === "fs.write" && TOOL_OUTPUT.test(event.target);
}

const capabilityId = (e: { kind: string; target: string }) => `${e.kind}|${e.target}`;

function group(events: readonly CapabilityEvent[]): Map<string, Capability> {
  const byId = new Map<string, Capability>();
  for (const event of events) {
    if (isToolOutput(event)) continue;
    const id = capabilityId(event);
    const found = byId.get(id);
    if (found) found.sources.push(event.source);
    else byId.set(id, { kind: event.kind, target: event.target, sources: [event.source] });
  }
  return byId;
}

const KIND_ORDER: CapabilityKind[] = ["network", "env", "fs.read", "process", "fs.write", "module"];

function byKindThenTarget(a: Capability, b: Capability): number {
  const kind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
  if (kind !== 0) return kind;
  return a.target < b.target ? -1 : a.target > b.target ? 1 : 0;
}

/**
 * What the head run does that the base run did not, and the reverse. A capability counts
 * as new only when nothing did it before: the same host contacted from a different file
 * is the same capability, so moving code around is not reported.
 */
export function diffEvents(
  base: readonly CapabilityEvent[],
  head: readonly CapabilityEvent[],
): CapabilityDiff {
  const before = group(base);
  const after = group(head);
  const added = [...after.entries()].filter(([id]) => !before.has(id)).map(([, c]) => c);
  const removed = [...before.entries()].filter(([id]) => !after.has(id)).map(([, c]) => c);
  return { added: added.sort(byKindThenTarget), removed: removed.sort(byKindThenTarget) };
}
