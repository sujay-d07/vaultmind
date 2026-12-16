import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { agentVaultAbi } from "@vaultmind/shared";
import { config } from "./config";
import { publicClient, walletFor } from "./chain";
import { writeAgentKey } from "./keys";

/**
 * Rotator: holds the ROTATOR key (which can only call rotateAgent) and swaps the agent's hot key on a schedule.
 * The new key is written to AGENT_KEY_FILE (0600) for the agent server; the old key dies onchain immediately.
 * If this process stops, the current key simply expires (fails safe).
 */
const everySec = Number(process.env.ROTATE_EVERY_SEC ?? 120);
const ttlSec = Number(process.env.ROTATED_KEY_TTL_SEC ?? 600);

async function rotateOnce() {
  const pk = process.env.ROTATOR_PRIVATE_KEY;
  if (!pk) throw new Error("ROTATOR_PRIVATE_KEY is not set");
  const rotator = privateKeyToAccount(pk as Hex);
  const nextKey = generatePrivateKey();
  const next = privateKeyToAccount(nextKey);
  const block = await publicClient.getBlock();
  const expiry = block.timestamp + BigInt(ttlSec);
  const { request } = await publicClient.simulateContract({
    account: rotator,
    address: config.vault,
    abi: agentVaultAbi,
    functionName: "rotateAgent",
    args: [next.address, expiry],
  });
  const tx = await walletFor(rotator).writeContract(request);
  await publicClient.waitForTransactionReceipt({ hash: tx });
  writeAgentKey(nextKey, next.address, Number(expiry));
  console.log(`[rotator] rotated agent key -> ${next.address} (expires in ${ttlSec}s) tx ${tx}`);
}

async function loop() {
  const once = process.argv.includes("--once");
  for (;;) {
    try {
      await rotateOnce();
    } catch (err) {
      console.error("[rotator] rotation failed (current key keeps working until it expires):", err instanceof Error ? err.message.split("\n")[0] : err);
    }
    if (once) return;
    await new Promise((r) => setTimeout(r, everySec * 1000));
  }
}

loop().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
