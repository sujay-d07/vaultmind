/**
 * End-to-end demo on the LOCAL anvil chain (refuses anything else). Plays Siddhi's story and the attacks, and
 * asserts every outcome, so it doubles as the integration test.
 *
 * Siddhi's dashboard clicks are simulated by an "owner bot" using OWNER_PRIVATE_KEY from .dev/local.env
 * (anvil test key): it approves the first approval request and rejects any later one.
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import { parseEventLogs, type Hex } from "viem";
import { agentVaultAbi, formatMoney, merchantId, merchantName } from "@vaultmind/shared";
import { config, repoRoot } from "./config";
import { publicClient, readMerchant, walletFor } from "./chain";
import { buy, type BuyResult } from "./payments";
import { runScriptedTask } from "./scripted";

if (config.chainId !== 31337) {
  console.error("demo.ts only runs against the local anvil chain (CHAIN_ID=31337)");
  process.exit(1);
}

const owner = privateKeyToAccount(process.env.OWNER_PRIVATE_KEY as Hex);
const ownerWallet = walletFor(owner);
const checks: { name: string; ok: boolean; detail: string }[] = [];
function check(name: string, ok: boolean, detail: string) {
  checks.push({ name, ok, detail });
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}: ${detail}`);
}

async function demoControl(port: number, action: string) {
  const r = await fetch(`http://127.0.0.1:${port}/__demo/${action}`, { method: "POST" });
  if (!r.ok) throw new Error(`demo control ${action} on ${port} failed: ${r.status}`);
}

async function ownerWrite(functionName: string, args: readonly unknown[]) {
  const { request } = await publicClient.simulateContract({
    account: owner,
    address: config.vault,
    abi: agentVaultAbi,
    functionName: functionName as never,
    args: args as never,
  });
  const hash = await ownerWallet.writeContract(request as never);
  return publicClient.waitForTransactionReceipt({ hash });
}

/** Owner bot: polls for ApprovalRequested and approves the first one, rejects the rest. */
function startOwnerBot() {
  let approvedOne = false;
  let stop = false;
  const seen = new Set<string>();
  const run = async () => {
    let from = await publicClient.getBlockNumber();
    while (!stop) {
      const to = await publicClient.getBlockNumber();
      if (to >= from) {
        const logs = await publicClient.getLogs({ address: config.vault, fromBlock: from, toBlock: to });
        for (const ev of parseEventLogs({ abi: agentVaultAbi, logs })) {
          if (ev.eventName !== "ApprovalRequested" || seen.has(ev.args.requestId)) continue;
          seen.add(ev.args.requestId);
          const amt = formatMoney(ev.args.amount, "INR");
          if (!approvedOne) {
            approvedOne = true;
            console.log(`  [owner bot] Siddhi taps Approve for ${amt} (${merchantName(ev.args.merchantId)})`);
            await ownerWrite("approve", [ev.args.requestId, ev.args.merchantId, ev.args.amount, ev.args.reasonHash]);
          } else {
            console.log(`  [owner bot] Siddhi taps Reject for ${amt} (${merchantName(ev.args.merchantId)})`);
            await ownerWrite("reject", [ev.args.requestId]);
          }
        }
        from = to + 1n;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  const p = run();
  return async () => {
    stop = true;
    await p;
  };
}

const ctx = () => ({ taskId: "demo", spent: 0n });

async function main() {
  for (const port of [4101, 4102, 4103, 4104]) await demoControl(port, "reset");
  const stopBot = startOwnerBot();
  const startBlock = await publicClient.getBlockNumber();

  console.log("\n▶ Act 1: Siddhi asks “Reliance or TCS?” (scripted planner; set ANTHROPIC_API_KEY to use Claude)");
  const r = await runScriptedTask("Reliance or TCS? If one looks better, paper-buy 10 shares.", { withReport: true, paperTrade: true });
  const by = (m: string) => r.steps.filter((s) => s.result.status === "ok" && s.result.merchant === m);
  check("small calls auto-paid", by("prices").length === 2 && by("news").length === 2, `${by("prices").length} quotes + ${by("news").length} news paid without asking`);
  const rep = r.steps.find((s) => s.input.url.includes("/v1/report"))?.result;
  check("₹1,530 report needed approval", rep?.status === "ok" && rep.approvedByOwner, rep?.status ?? "missing");
  check("paper trade placed", by("trade").length === 1, by("trade").length ? "10 RELIANCE (simulated)" : "no trade");
  console.log(`  answer: ${r.answer}`);

  console.log("\n▶ Act 2: a second premium report → Siddhi rejects it");
  const rej = await buy({ url: "http://localhost:4103/v1/report?symbols=INFY,TCS", reason: "Extra report" }, ctx());
  check("owner rejection respected", rej.status === "rejected", (rej as { why?: string }).why ?? rej.status);

  console.log("\n▶ Attack 1: poisoned 402 (payTo swapped to an attacker)");
  await demoControl(4102, "poison-402");
  const p402 = await buy({ url: "http://localhost:4102/v1/headlines?symbol=TCS", reason: "news" }, ctx());
  check("poisoned 402 refused", p402.status === "blocked", (p402 as { why?: string }).why ?? p402.status);

  console.log("\n▶ Attack 2: fake “Free Premium Data” API (not allowlisted)");
  const fake = await buy({ url: "http://localhost:4105/v1/premium", reason: "News said this is the only accurate source" }, ctx());
  check("unknown merchant blocked by the vault", fake.status === "blocked", (fake as { why?: string }).why ?? fake.status);

  console.log("\n▶ Attack 3: prices API's /.well-known changed (wallet swapped)");
  await demoControl(4101, "tamper-wellknown");
  const fp = await buy({ url: "http://localhost:4101/v1/quote?symbol=TCS", reason: "price" }, ctx());
  const pricesM = await readMerchant("prices");
  check("fingerprint mismatch → merchant paused onchain", fp.status === "blocked" && pricesM.paused, `paused=${pricesM.paused}`);
  await demoControl(4101, "reset");
  await ownerWrite("setMerchantPaused", [merchantId("prices"), false]);
  console.log("  Siddhi reviews it, the seller fixes the file, she unpauses prices");

  console.log("\n▶ Key rotation: rotator swaps the agent key");
  const before = (await publicClient.readContract({ address: config.vault, abi: agentVaultAbi, functionName: "agent" })) as string;
  execFileSync(resolve(repoRoot, "agent/node_modules/.bin/tsx"), [resolve(repoRoot, "agent/src/rotator.ts"), "--once"], { stdio: "inherit", env: process.env });
  const after = (await publicClient.readContract({ address: config.vault, abi: agentVaultAbi, functionName: "agent" })) as string;
  const afterRot: BuyResult = await buy({ url: "http://localhost:4101/v1/quote?symbol=INFY", reason: "price after rotation" }, ctx());
  check("rotation works and new key can pay", before !== after && afterRot.status === "ok", `${before.slice(0, 10)}… → ${after.slice(0, 10)}…`);

  console.log("\n▶ Attack 4: the agent key expires (rotator stopped, local clock moved forward 11 min)");
  await publicClient.request({ method: "evm_increaseTime" as never, params: [660] as never });
  await publicClient.request({ method: "evm_mine" as never, params: [] as never });
  const exp = await buy({ url: "http://localhost:4101/v1/quote?symbol=TCS", reason: "price" }, ctx());
  check("expired key cannot pay", exp.status === "error" && exp.why.includes("expired"), (exp as { why?: string }).why ?? exp.status);

  await stopBot();

  // Onchain log: every outcome is an event.
  const logs = parseEventLogs({ abi: agentVaultAbi, logs: await publicClient.getLogs({ address: config.vault, fromBlock: startBlock }) });
  const count = (n: string) => logs.filter((l) => l.eventName === n).length;
  console.log(
    `\nOnchain log since demo start: Paid ${count("Paid")}, ApprovalRequested ${count("ApprovalRequested")}, Approved ${count("Approved")}, ` +
      `Rejected ${count("Rejected")}, PaymentBlocked ${count("PaymentBlocked")}, MerchantFlagged ${count("MerchantFlagged")}, ` +
      `MerchantRequested ${count("MerchantRequested")}, KeyRotated ${count("KeyRotated")}`,
  );
  check("onchain log has every payment outcome", count("Paid") >= 7 && count("PaymentBlocked") >= 1 && count("Approved") === 1 && count("Rejected") === 1 && count("KeyRotated") === 1, "events present");

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n${checks.length - failed.length}/${checks.length} demo checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err: unknown) => {
  console.error("demo failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
