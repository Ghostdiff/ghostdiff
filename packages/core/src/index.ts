export const REPORT_SCHEMA_VERSION = 1;

export type CapabilityKind = "network" | "env" | "fs" | "process" | "module";

export interface CapabilitySource {
  file?: string;
  package?: string;
}

export interface CapabilityEvent {
  kind: CapabilityKind;
  target: string;
  source: CapabilitySource;
}

export function capabilityKey(event: CapabilityEvent): string {
  const origin = event.source.package ?? event.source.file ?? "unknown";
  return `${event.kind}|${event.target}|${origin}`;
}
