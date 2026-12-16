"use client";

import { useState } from "react";
import { useAccount } from "wagmi";
import { formatUsdc } from "@vaultmind/shared";
import { useMoney } from "@/lib/currency";
import { useChainNow, useIsOwner, useVaultWrite, type VaultState } from "@/lib/vault";
import { Badge, Button, Card, ErrorText, fmtDuration, short } from "./ui";

export function StatusStrip({ state }: { state: VaultState }) {
  const money = useMoney();
  const now = useChainNow();
  const isOwner = useIsOwner(state);
  const { address } = useAccount();
  const { write, isPending, error } = useVaultWrite();
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  const daily = state.rules.dailyCap;
  const pct = daily > 0n ? Number((state.committedToday * 1000n) / daily) / 10 : 0;
  const left = now !== undefined ? Number(state.agentExpiry) - now : undefined;
  const noAgent = state.agent === "0x0000000000000000000000000000000000000000";
  const keyTone = noAgent ? "red" : left !== undefined && left <= 0 ? "red" : left !== undefined && left < 120 ? "amber" : "green";

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
      <Card title="Vault balance">
        <div className="text-2xl font-semibold text-navy">{money(state.balance)}</div>
        <div className="mt-1 text-xs text-slate-500">
          {formatUsdc(state.balance)} · free {money(state.available)} · escrowed {money(state.reservedTotal)}
        </div>
      </Card>

      <Card title="Spent today (incl. pending)">
        <div className="flex items-baseline justify-between">
          <div className="text-2xl font-semibold text-navy">{money(state.committedToday)}</div>
          <div className="text-xs text-slate-500">of {money(daily)}</div>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={`h-full ${pct > 85 ? "bg-red-500" : pct > 60 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${Math.min(100, pct)}%` }} />
        </div>
        <div className="mt-1 text-xs text-slate-500">{state.openRequests.toString()} approval request(s) open</div>
      </Card>

      <Card title="Agent key">
        <div className="flex items-center gap-2">
          <Badge tone={keyTone}>{noAgent ? "Revoked" : left !== undefined && left <= 0 ? "Expired" : "Active"}</Badge>
          <span className="font-mono text-xs text-slate-600">{short(state.agent)}</span>
        </div>
        <div className="mt-2 text-sm text-slate-700">
          {noAgent ? "No agent can spend." : left === undefined ? "…" : left > 0 ? <>Expires in <b className="tabular-nums">{fmtDuration(left)}</b></> : "Expired: payments refused"}
        </div>
        <div className="mt-1 text-xs text-slate-500">Rotator {short(state.rotator)} can only rotate</div>
      </Card>

      <Card title="Emergency controls">
        <div className="flex flex-wrap items-center gap-2">
          {state.paused ? (
            <Button disabled={!isOwner || isPending} onClick={() => write("unpause")}>Unfreeze</Button>
          ) : (
            <Button variant="danger" disabled={!isOwner || isPending} onClick={() => write("pause")}>Freeze all spending</Button>
          )}
          {confirmRevoke ? (
            <>
              <Button variant="danger" disabled={!isOwner || isPending} onClick={async () => { await write("revokeAgent"); setConfirmRevoke(false); }}>Confirm revoke</Button>
              <Button variant="ghost" onClick={() => setConfirmRevoke(false)}>Cancel</Button>
            </>
          ) : (
            <Button variant="secondary" disabled={!isOwner || isPending || noAgent} onClick={() => setConfirmRevoke(true)}>Revoke agent key</Button>
          )}
        </div>
        <div className="mt-2 text-xs text-slate-500">
          {state.paused ? <Badge tone="red">Frozen</Badge> : <Badge tone="green">Live</Badge>}{" "}
          {!address ? "Connect the owner wallet to act." : !isOwner ? "Connected wallet is not the owner (read-only)." : "You are the owner."}
        </div>
        <ErrorText>{error}</ErrorText>
      </Card>
    </div>
  );
}
