import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Address } from "viem";
import { loadEnv, requireEnv } from "@vaultmind/shared/node";

export const repoRoot = resolve(fileURLToPath(import.meta.url), "../../..");
export const envFile = loadEnv(repoRoot);

function num(name: string, def: number): number {
  const v = process.env[name];
  if (v === undefined || v === "") return def;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${name} must be a non-negative number`);
  return n;
}

export const config = {
  rpcUrl: requireEnv("RPC_URL"),
  chainId: Number(requireEnv("CHAIN_ID")),
  vault: requireEnv("VAULT_ADDRESS") as Address,
  agentKeyFile: process.env.AGENT_KEY_FILE ?? resolve(repoRoot, ".dev/agent-key.json"),
  eventsFile: process.env.AGENT_EVENTS_FILE ?? resolve(repoRoot, ".dev/agent-events.jsonl"),
  /** Pinned model version (see README); change deliberately, not implicitly. */
  model: process.env.AGENT_MODEL ?? "claude-sonnet-5-5",
  promptVersion: "vaultmind-research-v1",
  mode: (process.env.AGENT_MODE ?? (process.env.ANTHROPIC_API_KEY ? "llm" : "scripted")) as "llm" | "scripted",
  // Per-task runaway guards (offchain; the vault's onchain caps still apply on top).
  maxToolCalls: num("AGENT_MAX_TOOL_CALLS", 8),
  maxModelTurns: num("AGENT_MAX_MODEL_TURNS", 10),
  maxTaskTokens: num("AGENT_MAX_TASK_TOKENS", 120_000),
  maxTaskSpendUsdc: num("AGENT_MAX_TASK_SPEND_USDC", 25),
  approvalWaitSec: num("AGENT_APPROVAL_WAIT_SEC", 300),
  httpTimeoutMs: num("AGENT_HTTP_TIMEOUT_MS", 10_000),
  port: num("AGENT_PORT", 4000),
};
