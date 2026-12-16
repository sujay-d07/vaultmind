import { describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import {
  computeFingerprint,
  formatMoney,
  isPaymentRequired,
  merchantId,
  merchantName,
  recoverResponseSigner,
  responseDigest,
} from "../src";

describe("merchant ids", () => {
  it("round-trips and matches Solidity bytes32(\"prices\")", () => {
    expect(merchantId("prices")).toBe("0x7072696365730000000000000000000000000000000000000000000000000000");
    expect(merchantName(merchantId("free-premium-data"))).toBe("free-premium-data");
  });
  it("rejects names that cannot be a merchant id", () => {
    expect(() => merchantId("Prices!")).toThrow();
    expect(() => merchantId("x".repeat(32))).toThrow();
  });
});

describe("fingerprint", () => {
  it("matches AgentVault.computeFingerprint (value read from the deployed contract)", () => {
    expect(
      computeFingerprint("http://localhost:4101", "0x90F79bf6EB2c4f870365E785982E1f101E93b906", "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955"),
    ).toBe("0x502159bec7efd3d34ab098efa48f116fbda6f0770da3b067ab625e6ce2bbe445");
  });
  it("changes when the wallet changes", () => {
    const a = computeFingerprint("http://x", "0x90F79bf6EB2c4f870365E785982E1f101E93b906", "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955");
    const b = computeFingerprint("http://x", "0x000000000000000000000000000000000000dEaD", "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955");
    expect(a).not.toBe(b);
  });
});

describe("currency", () => {
  it("formats 18 USDC at the fixed demo rate", () => {
    expect(formatMoney(18_000_000n, "INR")).toBe("₹1,530");
    expect(formatMoney(18_000_000n, "USD")).toBe("$18.00");
    expect(formatMoney(100_000n, "INR")).toBe("₹8.50");
  });
});

describe("protocol", () => {
  const good = {
    x402Version: 1,
    scheme: "vaultmind-vault",
    merchantId: "prices",
    amount: "100000",
    asset: "USDC",
    requestId: `0x${"ab".repeat(32)}`,
    payTo: "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
    vault: "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
    chainId: 31337,
    expiresAt: 0,
    description: "",
  };
  it("accepts a well-formed 402 body and rejects malformed ones", () => {
    expect(isPaymentRequired(good)).toBe(true);
    expect(isPaymentRequired({ ...good, amount: "-1" })).toBe(false);
    expect(isPaymentRequired({ ...good, requestId: "0x1234" })).toBe(false);
    expect(isPaymentRequired(null)).toBe(false);
  });
  it("signs and recovers a response, and detects tampering", async () => {
    const acct = privateKeyToAccount(`0x${"11".repeat(32)}`);
    const rid = good.requestId as `0x${string}`;
    const sig = await acct.signMessage({ message: { raw: responseDigest(rid, '{"a":1}') } });
    expect(await recoverResponseSigner(rid, '{"a":1}', sig)).toBe(acct.address);
    expect(await recoverResponseSigner(rid, '{"a":2}', sig)).not.toBe(acct.address);
  });
});
