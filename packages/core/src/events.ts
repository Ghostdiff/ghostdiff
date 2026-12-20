export const REPORT_SCHEMA_VERSION = 1;

/**
 * - `network`: a connection was opened (`host:port`) or a name was looked up (`dns:host`)
 * - `env`: an environment variable was read (`*` means the whole environment was copied)
 * - `fs.read`: a sensitive file was read (keys, tokens, `.env`)
 * - `fs.write`: a file or folder was created, changed or deleted
 * - `process`: a program was started
 * - `module`: a package or Node built-in module was loaded
 */
export type CapabilityKind = "network" | "env" | "fs.read" | "fs.write" | "process" | "module";

export interface CapabilitySource {
  /** Project file that caused the event, e.g. `<root>/src/api.ts`. */
  file?: string;
  /** npm package that caused the event, e.g. `axios`. */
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
