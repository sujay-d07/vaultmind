import { randomBytes } from "node:crypto";
import { decodeEventLog, type Address, type Hex, type PublicClient } from "viem";
import { agentVaultAbi, merchantId as toMerchantId } from "@vaultmind/shared";

type Issued = { amount: bigint; expiresAt: number; resource: string; used: boolean };

/**
 * Single-use payment request IDs and onchain verification of the vault's Paid event.
 * Kept in memory: a restart simply invalidates outstanding IDs (fail closed).
 */
export class PaymentBook {
  private issued = new Map<Hex, Issued>();

  constructor(
    private readonly client: PublicClient,
    private readonly vault: Address,
    private readonly merchantName: string,
    private readonly wallet: Address,
  ) {}

  issue(amount: bigint, resource: string, ttlSec: number): { requestId: Hex; expiresAt: number } {
    this.gc();
    const requestId = `0x${randomBytes(32).toString("hex")}` as Hex;
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSec;
    this.issued.set(requestId, { amount, expiresAt, resource, used: false });
    return { requestId, expiresAt };
  }

  /** Verify tx `txHash` contains a successful Paid(requestId, thisMerchant, thisWallet, >= amount) from the vault. */
  async verify(requestId: Hex, txHash: Hex, resource: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const rec = this.issued.get(requestId);
    if (!rec) return { ok: false, reason: "unknown requestId" };
    if (rec.used) return { ok: false, reason: "requestId already used" };
    if (rec.resource !== resource) return { ok: false, reason: "requestId was issued for a different resource" };
    if (Math.floor(Date.now() / 1000) > rec.expiresAt) return { ok: false, reason: "requestId expired" };

    let receipt;
    try {
      receipt = await this.client.getTransactionReceipt({ hash: txHash });
    } catch {
      return { ok: false, reason: "payment transaction not found" };
    }
    if (receipt.status !== "success") return { ok: false, reason: "payment transaction failed" };
    const wantId = toMerchantId(this.merchantName);
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== this.vault.toLowerCase()) continue;
      let ev;
      try {
        ev = decodeEventLog({ abi: agentVaultAbi, data: log.data, topics: log.topics });
      } catch {
        continue; // not an AgentVault event we know; skip
      }
      if (ev.eventName !== "Paid") continue;
      const a = ev.args;
      if (a.requestId !== requestId) continue;
      if (a.merchantId !== wantId) return { ok: false, reason: "paid a different merchant" };
      if (a.to.toLowerCase() !== this.wallet.toLowerCase()) return { ok: false, reason: "paid a different wallet" };
      if (a.amount < rec.amount) return { ok: false, reason: "underpaid" };
      rec.used = true; // burn before serving
      return { ok: true };
    }
    return { ok: false, reason: "no matching Paid event in transaction" };
  }

  private gc() {
    const now = Math.floor(Date.now() / 1000);
    for (const [k, v] of this.issued) if (v.used || v.expiresAt < now) this.issued.delete(k);
  }
}
