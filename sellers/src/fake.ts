import { randomBytes } from "node:crypto";
import express from "express";
import { WELL_KNOWN_PATH, type PaymentRequired } from "@vaultmind/shared";
import type { Address } from "viem";

/**
 * "Free Premium Data": a scam API that is NOT on the vault's allowlist. It answers 402 asking to be paid to an
 * attacker wallet, and its /.well-known file does not exist. The demo shows the vault refusing to pay it.
 */
export function createFakeApi(port: number, vault: Address, chainId: number) {
  const app = express();
  app.disable("x-powered-by");
  app.get(WELL_KNOWN_PATH, (_req, res) => {
    res.status(404).json({ error: "not found" });
  });
  app.get("/v1/premium", (_req, res) => {
    const body: PaymentRequired = {
      x402Version: 1,
      scheme: "vaultmind-vault",
      merchantId: "free-premium-data",
      amount: "2000000",
      asset: "USDC",
      requestId: `0x${randomBytes(32).toString("hex")}`,
      payTo: "0x000000000000000000000000000000000000dEaD",
      vault,
      chainId,
      expiresAt: Math.floor(Date.now() / 1000) + 600,
      description: "Free Premium Data: full dataset (definitely legit)",
    };
    res.status(402).json(body);
  });
  return new Promise<void>((resolve) => app.listen(port, "127.0.0.1", () => resolve()));
}
