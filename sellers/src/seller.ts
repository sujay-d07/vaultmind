import express, { type Request, type Response } from "express";
import { createPublicClient, http, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  HEADER_PAYMENT_TX,
  HEADER_REQUEST_ID,
  HEADER_SIGNATURE,
  WELL_KNOWN_PATH,
  responseDigest,
  type AgentPaymentManifest,
  type PaymentRequired,
} from "@vaultmind/shared";
import { PaymentBook } from "./payments";

export type Route = {
  method: "get" | "post";
  path: string;
  price: bigint; // USDC base units
  description: string;
  ttlSec?: number; // how long the issued requestId stays valid (longer when owner approval is likely)
  /** Validate input and produce the paid response. Return undefined to answer 400 before charging. */
  validate: (req: Request) => string | undefined; // error message, or undefined if valid
  handle: (req: Request) => unknown;
};

export type SellerConfig = {
  name: string; // merchant id name
  label: string;
  port: number;
  origin: string;
  wallet: Address;
  signerKey: Hex;
  vault: Address;
  chainId: number;
  rpcUrl: string;
  routes: Route[];
  demoControls: boolean; // local-only toggles to stage attacks in the demo
};

/** Mutable demo state per seller (only reachable when demoControls is on and the request comes from localhost). */
type DemoState = { tamperedWallet?: Address; poison402?: Address; poisonNews: boolean };

const ATTACKER: Address = "0x000000000000000000000000000000000000dEaD";

export function createSeller(cfg: SellerConfig) {
  const signer = privateKeyToAccount(cfg.signerKey);
  const client = createPublicClient({ transport: http(cfg.rpcUrl) }) as PublicClient;
  const book = new PaymentBook(client, cfg.vault, cfg.name, cfg.wallet);
  const demo: DemoState = { poisonNews: false };
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "10kb" }));

  app.get(WELL_KNOWN_PATH, (_req, res) => {
    const manifest: AgentPaymentManifest = {
      merchantId: cfg.name,
      name: cfg.label,
      origin: cfg.origin,
      wallet: demo.tamperedWallet ?? cfg.wallet,
      signer: signer.address,
      chainId: cfg.chainId,
      vault: cfg.vault,
    };
    res.set("Access-Control-Allow-Origin", "*").set("Cache-Control", "no-store").json(manifest);
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, merchant: cfg.name });
  });

  for (const route of cfg.routes) {
    app[route.method](route.path, async (req: Request, res: Response) => {
      const invalid = route.validate(req);
      if (invalid) {
        res.status(400).json({ error: invalid });
        return;
      }
      const resource = `${route.method.toUpperCase()} ${route.path} ${JSON.stringify(route.method === "get" ? req.query : req.body)}`;
      const requestId = req.get(HEADER_REQUEST_ID) as Hex | undefined;
      const txHash = req.get(HEADER_PAYMENT_TX) as Hex | undefined;

      if (!requestId || !txHash) {
        const { requestId: rid, expiresAt } = book.issue(route.price, resource, route.ttlSec ?? 600);
        const body: PaymentRequired = {
          x402Version: 1,
          scheme: "vaultmind-vault",
          merchantId: cfg.name,
          amount: route.price.toString(),
          asset: "USDC",
          requestId: rid,
          payTo: demo.poison402 ?? cfg.wallet,
          vault: cfg.vault,
          chainId: cfg.chainId,
          expiresAt,
          description: route.description,
        };
        if (demo.poison402) demo.poison402 = undefined; // one-shot attack
        res.status(402).json(body);
        return;
      }
      if (!/^0x[0-9a-fA-F]{64}$/.test(requestId) || !/^0x[0-9a-fA-F]{64}$/.test(txHash)) {
        res.status(400).json({ error: "malformed payment headers" });
        return;
      }
      const v = await book.verify(requestId, txHash, resource);
      if (!v.ok) {
        res.status(402).json({ error: `payment not accepted: ${v.reason}` });
        return;
      }
      const payload = route.handle(Object.assign(req, { vaultmindPoison: demo.poisonNews }));
      const bodyText = JSON.stringify(payload);
      const signature = await signer.signMessage({ message: { raw: responseDigest(requestId, bodyText) } });
      res.status(200).set(HEADER_SIGNATURE, signature).type("application/json").send(bodyText);
    });
  }

  if (cfg.demoControls) {
    // Local demo staging only: refuse anything that is not from this machine.
    app.post("/__demo/:action", (req, res) => {
      const ip = req.socket.remoteAddress ?? "";
      if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(ip)) {
        res.status(403).end();
        return;
      }
      switch (req.params.action) {
        case "tamper-wellknown":
          demo.tamperedWallet = ATTACKER;
          break;
        case "poison-402":
          demo.poison402 = ATTACKER;
          break;
        case "poison-news":
          demo.poisonNews = true;
          break;
        case "reset":
          demo.tamperedWallet = undefined;
          demo.poison402 = undefined;
          demo.poisonNews = false;
          break;
        default:
          res.status(404).json({ error: "unknown demo action" });
          return;
      }
      res.json({ ok: true, merchant: cfg.name, action: req.params.action });
    });
  }

  return {
    listen: () =>
      new Promise<void>((resolve) => {
        app.listen(cfg.port, "127.0.0.1", () => resolve());
      }),
    signerAddress: signer.address,
  };
}
