// packages/server/src/pi/paths.ts
import { homedir } from "node:os";
import { join } from "node:path";

export function agentHomeDir(): string {
  return join(homedir(), ".agent2026");
}
export function defaultPiSessionsDir(): string {
  return join(agentHomeDir(), "pi-sessions");
}
export function defaultPiAuthPath(): string {
  return join(agentHomeDir(), "pi", "auth.json");
}
export function defaultPiModelsPath(): string {
  return join(agentHomeDir(), "pi", "models.json");
}
export function defaultMigrationMarkerPath(): string {
  return join(agentHomeDir(), "pi-sessions", ".migrated-from-sqlite.json");
}
export function defaultPackagesRoot(): string {
  return join(agentHomeDir(), "packages");
}
export function defaultLegacyImportMarkerPath(): string {
  return join(agentHomeDir(), "pi", ".imported-legacy.json");
}
