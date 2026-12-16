import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Request } from "express";
import type { Address, Hex } from "viem";
import { DEMO_MERCHANTS } from "@vaultmind/shared";
import { loadEnv, requireEnv } from "@vaultmind/shared/node";
import { createSeller, type Route } from "./seller";
import { createFakeApi } from "./fake";
import { headlines, knownSymbol, paperOrder, quote, report } from "./data";

const repoRoot = resolve(fileURLToPath(import.meta.url), "../../..");
const envFile = loadEnv(repoRoot);

const symbolQuery = (req: Request) => (knownSymbol(req.query.symbol) ? undefined : "unknown or missing ?symbol=");

const ROUTES: Record<string, Route[]> = {
  prices: [
    {
      method: "get",
      path: "/v1/quote",
      price: 100_000n, // 0.10 USDC
      description: "Latest mock quote and P/E for one NSE symbol",
      validate: symbolQuery,
      handle: (req) => quote(String(req.query.symbol)),
    },
  ],
  news: [
    {
      method: "get",
      path: "/v1/headlines",
      price: 250_000n, // 0.25 USDC
      description: "Recent mock headlines for one symbol",
      validate: symbolQuery,
      handle: (req) =>
        headlines(String(req.query.symbol), (req as Request & { vaultmindPoison?: boolean }).vaultmindPoison === true),
    },
  ],
  report: [
    {
      method: "get",
      path: "/v1/report",
      price: 18_000_000n, // 18 USDC ≈ ₹1,530 at the demo rate: above the auto-pay threshold, needs approval
      description: "Premium side-by-side research report",
      ttlSec: 2 * 60 * 60,
      validate: (req) => {
        const syms = String(req.query.symbols ?? "").split(",").filter(Boolean);
        return syms.length >= 1 && syms.length <= 4 && syms.every(knownSymbol) ? undefined : "?symbols=A,B (1-4 known symbols)";
      },
      handle: (req) => report(String(req.query.symbols).split(",")),
    },
  ],
  trade: [
    {
      method: "post",
      path: "/v1/paper-order",
      price: 500_000n, // 0.50 USDC per simulated order
      description: "Place a PAPER (simulated) order",
      validate: (req) => {
        const b = req.body as { symbol?: unknown; side?: unknown; qty?: unknown } | undefined;
        if (!b || !knownSymbol(b.symbol)) return "body.symbol must be a known symbol";
        if (b.side !== "buy" && b.side !== "sell") return "body.side must be buy|sell";
        if (!Number.isInteger(b.qty) || (b.qty as number) < 1 || (b.qty as number) > 1000) return "body.qty must be 1-1000";
        return undefined;
      },
      handle: (req) => {
        const b = req.body as { symbol: string; side: "buy" | "sell"; qty: number };
        return paperOrder(b.symbol, b.side, b.qty);
      },
    },
  ],
};

async function main() {
  const vault = requireEnv("VAULT_ADDRESS") as Address;
  const chainId = Number(requireEnv("CHAIN_ID"));
  const rpcUrl = requireEnv("RPC_URL");
  const demoControls = process.env.DEMO_CONTROLS !== "0" && chainId === 31337;

  for (const m of DEMO_MERCHANTS) {
    const key = m.name.toUpperCase();
    const seller = createSeller({
      name: m.name,
      label: m.label,
      port: m.port,
      origin: process.env[`${key}_ORIGIN`] ?? `http://localhost:${m.port}`,
      wallet: requireEnv(`${key}_WALLET`) as Address,
      signerKey: requireEnv(`${key}_SIGNER_KEY`) as Hex,
      vault,
      chainId,
      rpcUrl,
      routes: ROUTES[m.name] ?? [],
      demoControls,
    });
    await seller.listen();
    console.log(`[sellers] ${m.name.padEnd(7)} http://localhost:${m.port}  signer ${seller.signerAddress}`);
  }
  if (demoControls) {
    await createFakeApi(4105, vault, chainId);
    console.log("[sellers] fake    http://localhost:4105  (NOT allowlisted: Free Premium Data)");
  }
  console.log(`[sellers] env ${envFile ?? "(process env)"}; demo controls ${demoControls ? "on (localhost only)" : "off"}`);
}

main().catch((err: unknown) => {
  console.error("[sellers] failed to start:", err instanceof Error ? err.message : err);
  process.exit(1);
});
