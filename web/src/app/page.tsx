"use client";

import { useAccount, useSwitchChain } from "wagmi";
import { DEMO_RATE_LABEL } from "@vaultmind/shared";
import { ActivityLog } from "@/components/activity-log";
import { Approvals } from "@/components/approvals";
import { AskPanel } from "@/components/ask-panel";
import { Header } from "@/components/header";
import { MerchantsCard } from "@/components/merchants-card";
import { RulesCard } from "@/components/rules-card";
import { StatusStrip } from "@/components/status-strip";
import { Button, Card } from "@/components/ui";
import { CHAIN_ID, VAULT, targetChain } from "@/lib/target";
import { useVaultState } from "@/lib/vault";

export default function Dashboard() {
  const { state, error, isLoading } = useVaultState();
  const { chainId, isConnected } = useAccount();
  const { switchChain } = useSwitchChain();

  return (
    <>
      <Header />
      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6">
        {isConnected && chainId !== CHAIN_ID && (
          <div className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm">
            Your wallet is on another network. Owner actions need {targetChain.name}.
            <Button onClick={() => switchChain({ chainId: CHAIN_ID })}>Switch network</Button>
          </div>
        )}
        {!VAULT ? (
          <Card title="No vault deployed">
            <p className="text-sm">No AgentVault deployment for chain {CHAIN_ID}. Run <code>pnpm dev:up</code> (local) or the Base Sepolia deploy script.</p>
          </Card>
        ) : error ? (
          <Card title="Cannot reach the vault">
            <p className="text-sm text-red-600">Could not read the vault at {VAULT}. Is the RPC running? ({error.message.split("\n")[0]})</p>
          </Card>
        ) : isLoading || !state ? (
          <p className="text-sm text-slate-500">Loading vault…</p>
        ) : (
          <>
            <StatusStrip state={state} />
            <div className="grid gap-6 lg:grid-cols-5">
              <div className="space-y-6 lg:col-span-3">
                <AskPanel />
                <Approvals state={state} />
                <ActivityLog />
              </div>
              <div className="space-y-6 lg:col-span-2">
                <RulesCard state={state} />
                <MerchantsCard state={state} />
              </div>
            </div>
            <footer className="pb-6 text-center text-xs text-slate-400">
              Vault {VAULT} · {DEMO_RATE_LABEL} · Market data is mocked for the demo · Team Yin Yang
            </footer>
          </>
        )}
      </main>
    </>
  );
}
