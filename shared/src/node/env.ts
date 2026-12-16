import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Load KEY=VALUE lines from VAULTMIND_ENV (default: <repo>/.dev/local.env written by scripts/dev-up.sh) into
 * process.env without overriding variables that are already set. Missing file is fine: env may come from the host.
 */
export function loadEnv(repoRoot: string): string | undefined {
  const file = process.env.VAULTMIND_ENV ?? resolve(repoRoot, ".dev/local.env");
  if (!existsSync(file)) return undefined;
  for (const raw of readFileSync(file, "utf8").split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq < 1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (process.env[key] === undefined) process.env[key] = value;
  }
  return file;
}

export function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing required env var ${name} (see .env.example)`);
  return v;
}
