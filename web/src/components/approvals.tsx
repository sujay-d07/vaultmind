"use client";

import { useMemo } from "react";
import { keccak256, toBytes, type Hex } from "viem";
import { merchantName } from "@vaultmind/shared";
import { useAgentEvents } from "@/lib/agent-api";
import { useMoney } from "@/lib/currency";
import { useChainNow, useIsOwner, useVaultLogs, useVaultWrite, type VaultState } from "@/lib/vault";
import { Badge, Button, Card, ErrorText, fmtDuration } from "./ui";

type Pending = { requestId: Hex; merchantId: Hex; amount: bigint; reasonHash: Hex; expiresAt: number };

export function Approvals({ state }: { state: VaultState }) {
  const money = useMoney();
  const now = useChainNow();
  const isOwner = useIsOwner(state);
  const { data: logs } = useVaultLogs();
  const { data: agentEvents } = useAgentEvents();
  const { write, isPending, error } = useVaultWrite();

  const pending = useMemo(() => {
    const open = new Map<Hex, Pending>();
    for (const l of logs ?? []) {
      if (l.eventName === "ApprovalRequested") {
        open.set(l.args.requestId, { requestId: l.args.requestId, merchantId: l.args.merchantId, amount: l.args.amount, reasonHash: l.args.reasonHash, expiresAt: Number(l.args.expiresAt) });
      } else if (l.eventName === "Approved" || l.eventName === "Rejected" || l.eventName === "Expired") {
        open.delete(l.args.requestId);
      }
    }
    return [...open.values()].reverse();
  }, [logs]);

  /** The reason text comes from the agent's log; we only trust it if it hashes to what the agent committed onchain. */
  const reasonFor = (p: Pending) => {
    const ev = agentEvents?.find((e) => e.requestId === p.requestId && e.reason);
    if (!ev?.reason) return { text: "Reason not available (agent offline)", verified: false };
    return { text: ev.reason, verified: keccak256(toBytes(ev.reason)) === p.reasonHash };
  };

  return (
    <Card title="Waiting for your approval" action={<Badge tone={pending.length ? "amber" : "slate"}>{pending.length} open</Badge>}>
      {pending.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing to approve. Purchases above {money(state.rules.approvalThreshold)} will appear here.</p>
      ) : (
        <ul className="space-y-3">
          {pending.map((p) => {
            const left = now !== undefined ? p.expiresAt - now : undefined;
            const expired = left !== undefined && left <= 0;
            const r = reasonFor(p);
            return (
              <li key={p.requestId} className="rounded-lg border border-amber-200 bg-amber-50/50 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-lg font-semibold text-navy">{money(p.amount)}</div>
                    <div className="text-sm text-slate-700">to <b>{merchantName(p.merchantId)}</b></div>
                  </div>
                  <div className="text-right text-xs text-slate-500">
                    {expired ? <Badge tone="red">Expired</Badge> : <>Expires in <span className="tabular-nums">{left === undefined ? "…" : fmtDuration(left)}</span></>}
                    <div className="mt-1 font-mono">{p.requestId.slice(0, 10)}…</div>
                  </div>
                </div>
                <p className="mt-2 text-sm text-slate-800">“{r.text}”</p>
                <p className="mt-1 text-xs text-slate-500">{r.verified ? "Reason matches the hash the agent committed onchain." : "Reason not verified against the onchain hash."}</p>
                <div className="mt-3 flex gap-2">
                  {expired ? (
                    <Button variant="secondary" disabled={isPending} onClick={() => write("expire", [p.requestId])}>Release escrow</Button>
                  ) : (
                    <>
                      <Button disabled={!isOwner || isPending} onClick={() => write("approve", [p.requestId, p.merchantId, p.amount, p.reasonHash])}>Approve {money(p.amount)}</Button>
                      <Button variant="secondary" disabled={!isOwner || isPending} onClick={() => write("reject", [p.requestId])}>Reject</Button>
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
