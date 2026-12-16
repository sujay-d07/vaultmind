"use client";

import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useReadContracts } from "wagmi";
import type { Address, Hex } from "viem";
import {
  WELL_KNOWN_PATH,
  agentVaultAbi,
  computeFingerprint,
  merchantName,
  type AgentPaymentManifest,
} from "@vaultmind/shared";
import { useMoney } from "@/lib/currency";
import { CHAIN_ID, VAULT } from "@/lib/target";
import { useChainNow, useIsOwner, useVaultLogs, useVaultWrite, type VaultState } from "@/lib/vault";
import { Badge, Button, Card, ErrorText, fmtDuration, short } from "./ui";

type M = {
  wallet: Address;
  signer: Address;
  fingerprint: Hex;
  perCallCap: bigint;
  dailyCap: bigint;
  spentDay: bigint;
  active: boolean;
  paused: boolean;
  origin: string;
};
type Q = { wallet: Address; eta: bigint; origin: string };

function VerifiedBadge({ origin, fingerprint }: { origin: string; fingerprint: Hex }) {
  const { data, isError } = useQuery({
    queryKey: ["wellknown", origin],
    queryFn: async () => {
      const r = await fetch(`${origin}${WELL_KNOWN_PATH}`, { cache: "no-store" });
      if (!r.ok) return "unreachable" as const;
      const m = (await r.json()) as AgentPaymentManifest;
      return computeFingerprint(m.origin, m.wallet, m.signer) === fingerprint ? ("verified" as const) : ("mismatch" as const);
    },
    refetchInterval: 5000,
    retry: false,
  });
  if (isError || data === "unreachable") return <Badge tone="slate">Unreachable</Badge>;
  if (!data) return <Badge tone="slate">Checking…</Badge>;
  return data === "verified" ? <Badge tone="green">Verified</Badge> : <Badge tone="red">Fingerprint changed</Badge>;
}

export function MerchantsCard({ state }: { state: VaultState }) {
  const money = useMoney();
  const isOwner = useIsOwner(state);
  const now = useChainNow();
  const { write, isPending, error } = useVaultWrite();
  const { data: logs } = useVaultLogs();
  const ids = state.merchantIds;
  const { data } = useReadContracts({
    allowFailure: false,
    contracts: ids.flatMap((id) => [
      { address: VAULT, abi: agentVaultAbi, chainId: CHAIN_ID, functionName: "merchant", args: [id] } as const,
      { address: VAULT, abi: agentVaultAbi, chainId: CHAIN_ID, functionName: "queuedChange", args: [id] } as const,
    ]),
    query: { enabled: ids.length > 0, refetchInterval: 3000 },
  });

  const suggestions = useMemo(() => {
    const out = new Map<string, string>();
    for (const l of logs ?? []) if (l.eventName === "MerchantRequested") out.set(l.args.merchantId, l.args.origin);
    for (const id of ids) out.delete(id);
    return [...out.entries()];
  }, [logs, ids]);

  return (
    <Card
      title="Allowed merchants (onchain allowlist)"
      action={<span className="text-xs text-slate-500">Adding or changing one waits 1h</span>}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 pr-3">Merchant</th>
              <th className="pr-3">Identity</th>
              <th className="pr-3">Caps</th>
              <th className="pr-3">Today</th>
              <th className="pr-3">Status</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {ids.map((id, i) => {
              const m = data?.[i * 2] as M | undefined;
              const q = data?.[i * 2 + 1] as Q | undefined;
              if (!m) return null;
              const queued = q && q.eta > 0n;
              const waiting = queued && now !== undefined && Number(q.eta) > now;
              return (
                <tr key={id} className="align-top">
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-navy">{merchantName(id)}</div>
                    <div className="text-xs text-slate-500">{m.origin}</div>
                  </td>
                  <td className="py-3 pr-3">
                    <VerifiedBadge origin={m.origin} fingerprint={m.fingerprint} />
                    <div className="mt-1 font-mono text-xs text-slate-500">pays {short(m.wallet)}</div>
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-700">
                    {money(m.perCallCap)} / call
                    <br />
                    {money(m.dailyCap)} / day
                  </td>
                  <td className="py-3 pr-3 text-xs text-slate-700">{money(m.spentDay)}</td>
                  <td className="py-3 pr-3">
                    {!m.active ? <Badge tone="slate">Removed</Badge> : m.paused ? <Badge tone="red">Paused</Badge> : <Badge tone="green">Active</Badge>}
                    {queued && (
                      <div className="mt-1 text-xs text-amber-700">
                        Change queued → {short(q.wallet)}
                        {waiting ? `, in ${fmtDuration(Number(q.eta) - (now ?? 0))}` : ", ready"}
                      </div>
                    )}
                  </td>
                  <td className="py-3 text-right">
                    {m.active && (
                      <Button variant="secondary" disabled={!isOwner || isPending} onClick={() => write("setMerchantPaused", [id, !m.paused])}>
                        {m.paused ? "Unpause" : "Pause"}
                      </Button>
                    )}
                    {queued && isOwner && (
                      <div className="mt-1 flex justify-end gap-1">
                        <Button variant="ghost" disabled={isPending || waiting} onClick={() => write("activateMerchant", [id])}>Apply</Button>
                        <Button variant="ghost" disabled={isPending} onClick={() => write("cancelMerchantChange", [id])}>Cancel</Button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {suggestions.length > 0 && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Suggested by the agent (not allowed)</div>
          <ul className="mt-2 space-y-1 text-sm">
            {suggestions.map(([id, origin]) => (
              <li key={id} className="flex items-center justify-between gap-2">
                <span>
                  <b>{merchantName(id as Hex)}</b> <span className="text-slate-500">{origin}</span>
                </span>
                <Badge tone="amber">Needs your review</Badge>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">The agent can only suggest. Adding a merchant is owner-only and waits out the 1h delay.</p>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
