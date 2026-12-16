"use client";

import { useState } from "react";
import { DEMO_RATES } from "@vaultmind/shared";
import { useCurrency, useMoney } from "@/lib/currency";
import { useIsOwner, useVaultWrite, type VaultState } from "@/lib/vault";
import { Button, Card, ErrorText, fmtDuration } from "./ui";

const toUsdcUnits = (v: string) => BigInt(Math.round(Number(v) * 1e6));
const fromUnits = (v: bigint) => (Number(v) / 1e6).toString();

export function RulesCard({ state }: { state: VaultState }) {
  const money = useMoney();
  const { currency } = useCurrency();
  const isOwner = useIsOwner(state);
  const { write, isPending, error } = useVaultWrite();
  const [editing, setEditing] = useState(false);
  const r = state.rules;
  const [form, setForm] = useState({ threshold: "", hardCap: "", daily: "", ttlMin: "", maxOpen: "" });

  const start = () => {
    setForm({
      threshold: fromUnits(r.approvalThreshold),
      hardCap: fromUnits(r.hardCap),
      daily: fromUnits(r.dailyCap),
      ttlMin: String(Number(r.approvalTtl) / 60),
      maxOpen: String(r.maxOpenRequests),
    });
    setEditing(true);
  };
  const save = async () => {
    const ok = await write("setRules", [
      {
        approvalThreshold: toUsdcUnits(form.threshold),
        hardCap: toUsdcUnits(form.hardCap),
        dailyCap: toUsdcUnits(form.daily),
        approvalTtl: BigInt(Math.round(Number(form.ttlMin) * 60)),
        maxOpenRequests: Number(form.maxOpen),
      },
    ]);
    if (ok) setEditing(false);
  };

  const rows: [string, string, string][] = [
    ["Auto-pay up to", money(r.approvalThreshold), "per call, no questions asked"],
    ["Ask me between", `${money(r.approvalThreshold)} – ${money(r.hardCap)}`, "held in escrow until you decide"],
    ["Never above (hard cap)", money(r.hardCap), "blocked even if you approve"],
    ["Daily limit", money(r.dailyCap), "pending requests count too"],
    ["Approval expires after", fmtDuration(Number(r.approvalTtl)), "escrow is released"],
    ["Max open requests", String(r.maxOpenRequests), "stops approval spam"],
  ];

  const rateText = currency === "USD" ? "$1" : currency === "INR" ? `₹${DEMO_RATES.INR}` : `€${DEMO_RATES.EUR}`;

  return (
    <Card
      title="Spending rules (enforced by the contract)"
      action={isOwner && !editing ? <Button variant="secondary" onClick={start}>Edit</Button> : null}
    >
      {!editing ? (
        <dl className="divide-y divide-slate-100">
          {rows.map(([k, v, hint]) => (
            <div key={k} className="flex items-center justify-between gap-4 py-2">
              <dt className="text-sm text-slate-600">
                {k}
                <div className="text-xs text-slate-400">{hint}</div>
              </dt>
              <dd className="text-right text-sm font-semibold text-navy">{v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="space-y-3">
          <p className="text-xs text-slate-500">Amounts in USDC (1 USDC ≈ {rateText} at the fixed demo rate).</p>
          {(
            [
              ["threshold", "Auto-pay limit (USDC)"],
              ["hardCap", "Hard cap per call (USDC)"],
              ["daily", "Daily limit (USDC)"],
              ["ttlMin", "Approval expiry (minutes, 5–10080)"],
              ["maxOpen", "Max open requests (1–10)"],
            ] as const
          ).map(([k, label]) => (
            <label key={k} className="block text-sm">
              <span className="text-slate-600">{label}</span>
              <input
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                inputMode="decimal"
                value={form[k]}
                onChange={(e) => setForm({ ...form, [k]: e.target.value })}
              />
            </label>
          ))}
          <p className="text-xs text-slate-500">The contract rejects inconsistent rules (auto-pay ≤ hard cap ≤ daily).</p>
          <div className="flex gap-2">
            <Button disabled={isPending} onClick={save}>Save onchain</Button>
            <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
