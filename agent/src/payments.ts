import {
  BaseError,
  ContractFunctionRevertedError,
  keccak256,
  parseEventLogs,
  toBytes,
  type Address,
  type Hex,
} from "viem";
import {
  BLOCK_REASON_TEXT,
  HEADER_PAYMENT_TX,
  HEADER_REQUEST_ID,
  HEADER_SIGNATURE,
  WELL_KNOWN_PATH,
  agentVaultAbi,
  blockReasonName,
  computeFingerprint,
  formatUsdc,
  isPaymentRequired,
  merchantId,
  recoverResponseSigner,
  type AgentPaymentManifest,
  type PaymentRequired,
} from "@vaultmind/shared";
import { config } from "./config";
import { publicClient, readMerchant, walletFor } from "./chain";
import { currentAgentAccount } from "./keys";
import { events } from "./events";

export type BuyInput = {
  url: string;
  method?: "GET" | "POST";
  body?: Record<string, unknown>;
  reason: string;
  maxPriceUsdc?: number;
};

export type BuyResult =
  | { status: "ok"; merchant: string; paid: bigint; approvedByOwner: boolean; data: unknown }
  | { status: "free"; data: unknown }
  | { status: "blocked"; merchant?: string; why: string }
  | { status: "rejected"; merchant: string; why: string }
  | { status: "error"; why: string };

type Ctx = { taskId: string; spent: bigint };

const MERCHANT_NAME_RE = /^[a-z0-9-]{1,31}$/;

async function httpCall(url: string, method: "GET" | "POST", body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method,
    headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "error", // a redirect could swap the origin after our checks
    signal: AbortSignal.timeout(config.httpTimeoutMs),
  });
  const text = await res.text();
  return { status: res.status, text, headers: res.headers };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Fetch the seller's /.well-known file and compute the fingerprint it claims today. */
async function observedFingerprint(origin: string): Promise<{ fp?: Hex; manifest?: AgentPaymentManifest; error?: string }> {
  try {
    const r = await httpCall(`${origin}${WELL_KNOWN_PATH}`, "GET", undefined);
    if (r.status !== 200) return { error: `/.well-known returned ${r.status}` };
    const m = parseJson(r.text) as AgentPaymentManifest | undefined;
    if (!m || typeof m.origin !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(m.wallet ?? "") || !/^0x[0-9a-fA-F]{40}$/.test(m.signer ?? "")) {
      return { error: "/.well-known file is malformed" };
    }
    return { fp: computeFingerprint(m.origin, m.wallet, m.signer), manifest: m };
  } catch (err) {
    return { error: `/.well-known unreachable: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function revertName(err: unknown): string | undefined {
  if (err instanceof BaseError) {
    const r = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError) return r.data?.errorName ?? r.reason ?? "reverted";
  }
  return undefined;
}

/**
 * The only code path that spends money. The model supplies a URL and a reason; everything else is deterministic:
 * 402 parsing, allowlist + origin + payTo checks, a fresh /.well-known fingerprint check, onchain payment by merchant
 * ID, approval waiting, and signature verification of the paid response.
 */
export async function buy(input: BuyInput, ctx: Ctx): Promise<BuyResult> {
  const method = input.method ?? "GET";
  const reason = input.reason.slice(0, 280);
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    return { status: "error", why: "invalid URL" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { status: "error", why: "only http(s) URLs" };
  if (url.protocol === "http:" && config.chainId !== 31337) return { status: "error", why: "https required off the local chain" };

  // 1. Ask without paying.
  let first;
  try {
    first = await httpCall(url.toString(), method, input.body);
  } catch (err) {
    return { status: "error", why: `request failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (first.status >= 200 && first.status < 300) return { status: "free", data: parseJson(first.text) ?? first.text };
  if (first.status !== 402) return { status: "error", why: `seller answered ${first.status}: ${first.text.slice(0, 200)}` };

  const pr = parseJson(first.text);
  if (!isPaymentRequired(pr)) return { status: "error", why: "402 reply is not a valid payment request" };
  const offer: PaymentRequired = pr;
  if (!MERCHANT_NAME_RE.test(offer.merchantId)) return { status: "error", why: "402 names an invalid merchant id" };
  const name = offer.merchantId;
  const amount = BigInt(offer.amount);
  const requestId = offer.requestId;
  const reasonHash = keccak256(toBytes(reason));
  const base = { taskId: ctx.taskId, merchant: name, amount: amount.toString(), requestId, reason };

  if (offer.chainId !== config.chainId || offer.vault.toLowerCase() !== config.vault.toLowerCase()) {
    events.push({ ...base, type: "payment_refused", detail: "402 is for a different chain or vault" });
    return { status: "blocked", merchant: name, why: "payment request is for a different chain or vault" };
  }
  if (input.maxPriceUsdc !== undefined && amount > BigInt(Math.round(input.maxPriceUsdc * 1e6))) {
    events.push({ ...base, type: "payment_refused", detail: `price ${formatUsdc(amount)} above the agent's max` });
    return { status: "blocked", merchant: name, why: `price ${formatUsdc(amount)} is above your max_price_usdc` };
  }
  if (ctx.spent + amount > BigInt(Math.round(config.maxTaskSpendUsdc * 1e6))) {
    events.push({ ...base, type: "guard_tripped", detail: `task spend guard (${config.maxTaskSpendUsdc} USDC) would be exceeded` });
    return { status: "blocked", merchant: name, why: "this task's spend guard would be exceeded" };
  }

  // 2. Allowlist (onchain registry is the source of truth).
  const m = await readMerchant(name);
  const account = currentAgentAccount();
  const wallet = walletFor(account);

  if (!m.active) {
    // Let the vault refuse it so the attempt is in the onchain log, then suggest it to the owner.
    const blocked = await payOnchain(name, amount, requestId, reasonHash, base);
    if (blocked.kind === "error") return { status: "error", why: blocked.why };
    try {
      const { request } = await publicClient.simulateContract({
        account,
        address: config.vault,
        abi: agentVaultAbi,
        functionName: "requestMerchant",
        args: [merchantId(name), url.origin],
      });
      const tx = await wallet.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash: tx });
      events.push({ ...base, type: "merchant_requested", txHash: tx, detail: `asked owner to review ${url.origin}` });
    } catch (err) {
      events.push({ ...base, type: "merchant_requested", detail: `suggestion not sent (${revertName(err) ?? "error"})` });
    }
    return { status: "blocked", merchant: name, why: "merchant is not on the owner's allowlist; the vault refused and the owner was asked to review it" };
  }

  // 3. Origin must match what the owner registered (stops look-alike hosts reusing a real merchant id).
  if (url.origin !== m.origin) {
    events.push({ ...base, type: "payment_refused", detail: `origin ${url.origin} is not the registered ${m.origin}` });
    return { status: "blocked", merchant: name, why: "this host is not the registered origin for that merchant" };
  }

  // 4. Poisoned 402: the vault would ignore payTo anyway, but a mismatch means the reply was tampered with.
  if (offer.payTo.toLowerCase() !== m.wallet.toLowerCase()) {
    events.push({
      ...base,
      type: "payment_refused",
      detail: `poisoned 402: asked to pay ${offer.payTo}, registered wallet is ${m.wallet}. Not paying.`,
    });
    return { status: "blocked", merchant: name, why: "the 402 reply asked to pay an unregistered address (tampered); refused" };
  }

  // 5. Fresh fingerprint check before every payment.
  const obs = await observedFingerprint(m.origin);
  if (!obs.fp) {
    events.push({ ...base, type: "payment_refused", detail: `fingerprint check failed: ${obs.error}` });
    return { status: "blocked", merchant: name, why: `could not verify the merchant (${obs.error})` };
  }
  if (obs.fp !== m.fingerprint) {
    let tx: Hex | undefined;
    try {
      const { request } = await publicClient.simulateContract({
        account,
        address: config.vault,
        abi: agentVaultAbi,
        functionName: "flagMerchant",
        args: [merchantId(name), obs.fp],
      });
      tx = await wallet.writeContract(request);
      await publicClient.waitForTransactionReceipt({ hash: tx });
    } catch (err) {
      events.push({ ...base, type: "key_error", detail: `could not flag merchant: ${revertName(err) ?? "error"}` });
    }
    events.push({
      ...base,
      type: "merchant_flagged",
      txHash: tx,
      detail: `/.well-known changed (wallet now ${obs.manifest?.wallet}); merchant paused onchain, owner alerted`,
    });
    return { status: "blocked", merchant: name, why: "merchant identity changed since the owner approved it; merchant paused" };
  }

  // 6. Pay through the vault.
  const paid = await payOnchain(name, amount, requestId, reasonHash, base);
  if (paid.kind === "error") return { status: "error", why: paid.why };
  if (paid.kind === "blocked") return { status: "blocked", merchant: name, why: paid.why };

  let txHash = paid.txHash;
  let approvedByOwner = false;
  if (paid.kind === "pending") {
    const res = await waitForApproval(requestId, base);
    if (res.kind !== "approved") return { status: "rejected", merchant: name, why: res.why };
    txHash = res.txHash;
    approvedByOwner = true;
  }

  // 7. Collect the goods and verify the merchant's signature against the onchain signer.
  let second;
  try {
    second = await httpCall(url.toString(), method, input.body, { [HEADER_REQUEST_ID]: requestId, [HEADER_PAYMENT_TX]: txHash });
  } catch (err) {
    return { status: "error", why: `paid, but fetching the result failed: ${err instanceof Error ? err.message : String(err)}` };
  }
  if (second.status !== 200) return { status: "error", why: `paid, but seller answered ${second.status}: ${second.text.slice(0, 200)}` };
  const sig = second.headers.get(HEADER_SIGNATURE) as Hex | null;
  if (!sig) return { status: "error", why: "seller response is unsigned; discarded" };
  const signer = await recoverResponseSigner(requestId, second.text, sig).catch(() => undefined);
  if (!signer || signer.toLowerCase() !== m.signer.toLowerCase()) {
    events.push({ ...base, type: "payment_refused", detail: "response signature does not match the registered signer; data discarded" });
    return { status: "error", why: "response signature invalid; data discarded" };
  }
  ctx.spent += amount;
  events.push({ ...base, type: "data_received", txHash, detail: `signed response verified (${second.text.length} bytes)` });
  return { status: "ok", merchant: name, paid: amount, approvedByOwner, data: parseJson(second.text) };
}

type PayOutcome =
  | { kind: "paid"; txHash: Hex }
  | { kind: "pending"; txHash: Hex }
  | { kind: "blocked"; why: string; txHash: Hex }
  | { kind: "error"; why: string };

async function payOnchain(
  name: string,
  amount: bigint,
  requestId: Hex,
  reasonHash: Hex,
  base: Record<string, string>,
): Promise<PayOutcome> {
  const account = currentAgentAccount();
  const wallet = walletFor(account);
  try {
    await ensureGas(account.address);
    const { request } = await publicClient.simulateContract({
      account,
      address: config.vault,
      abi: agentVaultAbi,
      functionName: "pay",
      args: [merchantId(name), amount, requestId, reasonHash],
    });
    const txHash = await wallet.writeContract(request);
    const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
    if (receipt.status !== "success") return { kind: "error", why: "payment transaction reverted" };
    const logs = parseEventLogs({ abi: agentVaultAbi, logs: receipt.logs });
    for (const l of logs) {
      if (l.eventName === "Paid") {
        events.push({ ...base, type: "payment_paid", txHash, detail: `auto-paid ${formatUsdc(amount)} within the rules` });
        return { kind: "paid", txHash };
      }
      if (l.eventName === "ApprovalRequested") {
        events.push({ ...base, type: "payment_pending", txHash, detail: `${formatUsdc(amount)} is above the auto-pay limit; waiting for owner approval` });
        return { kind: "pending", txHash };
      }
      if (l.eventName === "PaymentBlocked") {
        const r = blockReasonName(Number(l.args.reason));
        events.push({ ...base, type: "payment_blocked_onchain", txHash, detail: `vault blocked it: ${BLOCK_REASON_TEXT[r]}` });
        return { kind: "blocked", why: `the vault blocked the payment: ${BLOCK_REASON_TEXT[r]}`, txHash };
      }
    }
    return { kind: "error", why: "payment transaction had no recognisable outcome" };
  } catch (err) {
    const name_ = revertName(err);
    const detail =
      name_ === "AgentKeyExpired"
        ? "agent key has expired; the owner must renew it (or the rotator must rotate)"
        : name_ === "NotAgent"
          ? "this key is not the vault's agent (revoked or rotated away)"
          : `payment call failed: ${name_ ?? (err instanceof Error ? err.message.split("\n")[0] : String(err))}`;
    events.push({ ...base, type: "key_error", detail });
    return { kind: "error", why: detail };
  }
}

async function ensureGas(addr: Address) {
  const bal = await publicClient.getBalance({ address: addr });
  const target = (await publicClient.readContract({ address: config.vault, abi: agentVaultAbi, functionName: "gasTopUpAmount" })) as bigint;
  if (bal >= target / 2n || bal === 0n) return; // zero balance cannot pay for the top-up tx; rotation tops up new keys
  const account = currentAgentAccount();
  const { request } = await publicClient.simulateContract({
    account,
    address: config.vault,
    abi: agentVaultAbi,
    functionName: "requestGasTopUp",
  });
  await publicClient.waitForTransactionReceipt({ hash: await walletFor(account).writeContract(request) });
}

async function waitForApproval(
  requestId: Hex,
  base: Record<string, string>,
): Promise<{ kind: "approved"; txHash: Hex } | { kind: "no"; why: string }> {
  const deadline = Date.now() + config.approvalWaitSec * 1000;
  const fromBlock = await publicClient.getBlockNumber(); // approval can only land after we start waiting
  while (Date.now() < deadline) {
    const r = (await publicClient.readContract({
      address: config.vault,
      abi: agentVaultAbi,
      functionName: "requests",
      args: [requestId],
    })) as readonly [Hex, bigint, Hex, bigint, bigint, number];
    const status = Number(r[5]);
    if (status === 2) {
      const logs = await publicClient.getContractEvents({
        address: config.vault,
        abi: agentVaultAbi,
        eventName: "Approved",
        args: { requestId },
        fromBlock,
      });
      const log = logs.at(-1);
      if (!log?.transactionHash) return { kind: "no", why: "approved, but approval transaction not found" };
      events.push({ ...base, type: "payment_approved", txHash: log.transactionHash, detail: "owner approved; paid from escrow" });
      return { kind: "approved", txHash: log.transactionHash };
    }
    if (status === 3) {
      events.push({ ...base, type: "payment_rejected", detail: "owner rejected the request" });
      return { kind: "no", why: "the owner rejected this purchase" };
    }
    if (status === 4) {
      events.push({ ...base, type: "payment_rejected", detail: "approval request expired" });
      return { kind: "no", why: "the approval request expired" };
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
  events.push({ ...base, type: "payment_rejected", detail: `no owner decision within ${config.approvalWaitSec}s; still pending onchain` });
  return { kind: "no", why: "the owner has not decided yet; the request stays pending in the dashboard" };
}
