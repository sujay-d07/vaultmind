"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { DEMO_RATE_LABEL, type Currency } from "@vaultmind/shared";
import { useCurrency } from "@/lib/currency";
import { targetChain } from "@/lib/target";

const OPTIONS: { c: Currency; label: string }[] = [
  { c: "INR", label: "₹" },
  { c: "USD", label: "$" },
  { c: "EUR", label: "€" },
];

export function Header() {
  const { currency, setCurrency } = useCurrency();
  return (
    <header className="border-b border-slate-200 bg-navy text-white">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <div className="grid h-8 w-8 place-items-center rounded-lg bg-gold font-bold text-navy">V</div>
          <div>
            <div className="text-base font-semibold leading-tight">VaultMind</div>
            <div className="text-xs text-white/60">Your AI pays per request. You set the rules, onchain.</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="rounded-md bg-white/10 px-2 py-1 text-xs">{targetChain.name}</span>
          <div className="flex items-center rounded-lg bg-white/10 p-0.5" title={DEMO_RATE_LABEL}>
            {OPTIONS.map((o) => (
              <button
                key={o.c}
                onClick={() => setCurrency(o.c)}
                className={`rounded-md px-2.5 py-1 text-sm ${currency === o.c ? "bg-gold font-semibold text-navy" : "text-white/80 hover:text-white"}`}
                aria-label={`Show amounts in ${o.c}`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <ConnectButton showBalance={false} chainStatus="icon" accountStatus="address" />
        </div>
      </div>
    </header>
  );
}
