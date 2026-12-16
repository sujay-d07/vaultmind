"use client";

import { useMemo, useState } from "react";
import { BLOCK_REASON_TEXT, blockReasonName, merchantName } from "@vaultmind/shared";
import { useAgentEvents, type AgentEvent } from "@/lib/agent-api";
import { useMoney } from "@/lib/currency";
import { explorerTx } from "@/lib/target";
import { useVaultLogs, type VaultLog } from "@/lib/vault";
import { Badge, Card, short } from "./ui";

type Tone = "green" | "amber" | "red" | "blue" | "slate";
type Row = { key: string; ts?: number; tone: Tone; label: string; text: string; tx?: string; source: "onchain" | "agent" };

function describe(l: VaultLog, money: (a: bigint) => string): Omit<Row, "key" | "ts" | "tx" | "source"> | undefined {
  switch (l.eventName) {
    case "Paid":
      return { tone: "green", label: l.args.approved ? "Paid (approved)" : "Paid", text: `${money(l.args.amount)} to ${merchantName(l.args.merchantId)} → ${short(l.args.to)}` };
    case "ApprovalRequested":
      return { tone: "amber", label: "Needs approval", text: `${money(l.args.amount)} to ${merchantName(l.args.merchantId)} (escrowed)` };
    case "Approved":
      return { tone: "green", label: "Approved", text: `${money(l.args.amount)} to ${merchantName(l.args.merchantId)}` };
    case "Rejected":
      return { tone: "slate", label: "Rejected", text: `${money(l.args.amount)} to ${merchantName(l.args.merchantId)}; escrow released` };
    case "Expired":
      return { tone: "slate", label: "Expired", text: `${money(l.args.amount)} to ${merchantName(l.args.merchantId)}; escrow released` };
    case "PaymentBlocked":
      return { tone: "red", label: "Blocked", text: `${money(l.args.amount)} to ${merchantName(l.args.merchantId)}: ${BLOCK_REASON_TEXT[blockReasonName(Number(l.args.reason))]}` };
    case "MerchantFlagged":
      return { tone: "red", label: "Merchant flagged", text: `${merchantName(l.args.merchantId)}: /.well-known fingerprint changed; paused` };
    case "MerchantPaused":
      return { tone: l.args.paused ? "amber" : "green", label: l.args.paused ? "Merchant paused" : "Merchant unpaused", text: merchantName(l.args.merchantId) };
    case "MerchantRequested":
      return { tone: "blue", label: "Agent suggested merchant", text: `${merchantName(l.args.merchantId)} at ${l.args.origin}` };
    case "MerchantQueued":
      return { tone: "blue", label: "Merchant change queued", text: `${merchantName(l.args.merchantId)} → ${short(l.args.wallet)} (1h delay)` };
    case "MerchantActivated":
      return { tone: "blue", label: "Merchant active", text: `${merchantName(l.args.merchantId)} pays ${short(l.args.wallet)}` };
    case "KeyRotated":
      return { tone: "blue", label: "Key rotated", text: `${short(l.args.oldAgent)} → ${short(l.args.newAgent)}` };
    case "AgentSet":
      return { tone: "blue", label: "Agent key set", text: short(l.args.agent) };
    case "AgentRevoked":
      return { tone: "red", label: "Agent key revoked", text: short(l.args.agent) };
    case "RulesUpdated":
      return { tone: "blue", label: "Rules changed", text: `auto-pay ≤ ${money(l.args.approvalThreshold)}, hard cap ${money(l.args.hardCap)}, daily ${money(l.args.dailyCap)}` };
    case "Paused":
      return { tone: "red", label: "Vault frozen", text: "all spending stopped" };
    case "Unpaused":
      return { tone: "green", label: "Vault unfrozen", text: "spending resumed" };
    case "Deposited":
      return { tone: "slate", label: "Deposit", text: money(l.args.amount) };
    case "Withdrawn":
      return { tone: "slate", label: "Withdrawal", text: money(l.args.amount) };
    case "GasTopUp":
      return { tone: "slate", label: "Gas top-up", text: `${short(l.args.to)} (capped daily)` };
    default:
      return undefined;
  }
}

const AGENT_SHOWN = new Set(["payment_refused", "key_error", "guard_tripped"]);

function agentRow(e: AgentEvent, i: number): Row {
  return {
    key: `a-${e.ts}-${i}`,
    ts: Math.floor(e.ts / 1000),
    tone: e.type === "guard_tripped" ? "amber" : "red",
    label: e.type === "key_error" ? "Agent key refused" : e.type === "guard_tripped" ? "Agent guard" : "Refused by agent",
    text: `${e.merchant ? `${e.merchant}: ` : ""}${e.detail}`,
    source: "agent",
  };
}

export function ActivityLog() {
  const money = useMoney();
  const { data: logs, isError } = useVaultLogs();
  const { data: agentEvents } = useAgentEvents();
  const [filter, setFilter] = useState<"payments" | "all">("payments");

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const l of logs ?? []) {
      const d = describe(l, money);
      if (!d) continue;
      if (filter === "payments" && !["Paid", "ApprovalRequested", "Approved", "Rejected", "Expired", "PaymentBlocked", "MerchantFlagged", "KeyRotated", "AgentRevoked", "Paused", "Unpaused", "MerchantRequested"].includes(l.eventName)) continue;
      out.push({ ...d, key: `${l.transactionHash}-${l.logIndex}`, ts: l.timestamp, tx: l.transactionHash ?? undefined, source: "onchain" });
    }
    (agentEvents ?? []).forEach((e, i) => {
      if (AGENT_SHOWN.has(e.type)) out.push(agentRow(e, i));
    });
    return out.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0)).slice(0, 80);
  }, [logs, agentEvents, filter, money]);

  return (
    <Card
      title="Activity log"
      action={
        <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
          {(["payments", "all"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`rounded-md px-2 py-1 ${filter === f ? "bg-white font-semibold shadow-sm" : "text-slate-600"}`}>
              {f === "payments" ? "Payments & security" : "Everything"}
            </button>
          ))}
        </div>
      }
    >
      {isError && <p className="text-sm text-red-600">Could not read the chain. Is the RPC running?</p>}
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">No activity yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {rows.map((r) => {
            const href = r.tx ? explorerTx(r.tx) : undefined;
            return (
              <li key={r.key} className="flex items-start gap-3 py-2">
                <div className="w-28 shrink-0"><Badge tone={r.tone}>{r.label}</Badge></div>
                <div className="min-w-0 flex-1 text-sm text-slate-800">{r.text}</div>
                <div className="shrink-0 text-right text-xs text-slate-400">
                  {r.ts ? new Date(r.ts * 1000).toLocaleTimeString() : ""}
                  <div>
                    {r.source === "agent" ? (
                      "offchain · agent"
                    ) : href ? (
                      <a className="underline" href={href} target="_blank" rel="noreferrer">{short(r.tx, 8)}</a>
                    ) : (
                      <span className="font-mono">{short(r.tx, 8)}</span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate-400">Onchain rows are read live from the vault&apos;s events (no database). “offchain · agent” rows are checks the agent&apos;s payment module refused before spending gas.</p>
    </Card>
  );
}
