import { encodePacked, keccak256, recoverMessageAddress, toBytes, type Address, type Hex } from "viem";

/**
 * x402-style payment protocol, adapted so the vault (not a facilitator) moves the money:
 * 1. Client calls a paid endpoint without payment -> 402 with a PaymentRequired body.
 * 2. Agent pays `vault.pay(merchantId, amount, requestId, reasonHash)`. The vault resolves the payee from its
 *    onchain registry; `payTo` in the 402 body is informational and never used.
 * 3. Client retries with headers X-VaultMind-Request-Id + X-VaultMind-Payment-Tx.
 * 4. Seller verifies the Paid event onchain, burns the requestId, returns data signed by its signer key.
 */
export const HEADER_REQUEST_ID = "x-vaultmind-request-id";
export const HEADER_PAYMENT_TX = "x-vaultmind-payment-tx";
export const HEADER_SIGNATURE = "x-vaultmind-signature";
export const WELL_KNOWN_PATH = "/.well-known/agent-payment.json";

export type PaymentRequired = {
  x402Version: 1;
  scheme: "vaultmind-vault";
  merchantId: string; // short name, e.g. "prices"
  amount: string; // USDC base units (6 decimals)
  asset: "USDC";
  requestId: Hex; // single-use, issued by the seller
  payTo: Address; // informational only: the vault pays its registered wallet
  vault: Address;
  chainId: number;
  expiresAt: number; // unix seconds
  description: string;
};

export type AgentPaymentManifest = {
  merchantId: string;
  name: string;
  origin: string;
  wallet: Address;
  signer: Address;
  chainId: number;
  vault: Address;
};

/** Digest a seller signs for a response body: keccak256(requestId ‖ keccak256(body)). */
export function responseDigest(requestId: Hex, body: string): Hex {
  return keccak256(encodePacked(["bytes32", "bytes32"], [requestId, keccak256(toBytes(body))]));
}

export async function recoverResponseSigner(requestId: Hex, body: string, signature: Hex): Promise<Address> {
  return recoverMessageAddress({ message: { raw: responseDigest(requestId, body) }, signature });
}

export function isPaymentRequired(x: unknown): x is PaymentRequired {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return (
    o.x402Version === 1 &&
    o.scheme === "vaultmind-vault" &&
    typeof o.merchantId === "string" &&
    typeof o.amount === "string" &&
    /^\d+$/.test(o.amount) &&
    typeof o.requestId === "string" &&
    /^0x[0-9a-fA-F]{64}$/.test(o.requestId)
  );
}
