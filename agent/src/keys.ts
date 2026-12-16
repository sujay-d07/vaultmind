import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { config } from "./config";

type KeyFile = { privateKey: Hex; address: string; expiry: number };

/**
 * The agent's hot key. Re-read before every payment so a rotation takes effect immediately.
 * Source: AGENT_KEY_FILE (written by the rotator) if present, else AGENT_PRIVATE_KEY.
 * The key never leaves this module except as a viem account; it is never logged or shown to the model.
 */
export function currentAgentAccount(): PrivateKeyAccount {
  if (existsSync(config.agentKeyFile)) {
    const k = JSON.parse(readFileSync(config.agentKeyFile, "utf8")) as KeyFile;
    if (!/^0x[0-9a-fA-F]{64}$/.test(k.privateKey)) throw new Error("agent key file is malformed");
    return privateKeyToAccount(k.privateKey);
  }
  const pk = process.env.AGENT_PRIVATE_KEY;
  if (!pk || !/^0x[0-9a-fA-F]{64}$/.test(pk)) throw new Error("no agent key: set AGENT_PRIVATE_KEY or run the rotator");
  return privateKeyToAccount(pk as Hex);
}

/** Atomic write with owner-only permissions. */
export function writeAgentKey(privateKey: Hex, address: string, expiry: number) {
  const tmp = `${config.agentKeyFile}.tmp`;
  writeFileSync(tmp, JSON.stringify({ privateKey, address, expiry } satisfies KeyFile), { mode: 0o600 });
  renameSync(tmp, config.agentKeyFile);
}
