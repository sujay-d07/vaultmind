"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useAccount, usePublicClient, useReadContracts, useWriteContract } from "wagmi";
import { parseEventLogs, type Address, type Hex } from "viem";
import { agentVaultAbi, mockUSDCAbi } from "@vaultmind/shared";
import { CHAIN_ID, DEPLOY_BLOCK, USDC, VAULT } from "./target";

const vaultC = { address: VAULT, abi: agentVaultAbi, chainId: CHAIN_ID } as const;

export type Rules = { approvalThreshold: bigint; hardCap: bigint; dailyCap: bigint; approvalTtl: bigint; maxOpenRequests: number };

export function useVaultState() {
  const { data, isLoading, error, refetch } = useReadContracts({
    allowFailure: false,
    contracts: [
      { ...vaultC, functionName: "rules" },
      { ...vaultC, functionName: "agent" },
      { ...vaultC, functionName: "agentExpiry" },
      { ...vaultC, functionName: "paused" },
      { ...vaultC, functionName: "owner" },
      { ...vaultC, functionName: "committedToday" },
      { ...vaultC, functionName: "reservedTotal" },
      { ...vaultC, functionName: "openRequests" },
      { ...vaultC, functionName: "available" },
      { ...vaultC, functionName: "rotator" },
      { ...vaultC, functionName: "allMerchantIds" },
      { address: USDC, abi: mockUSDCAbi, chainId: CHAIN_ID, functionName: "balanceOf", args: [VAULT ?? "0x0000000000000000000000000000000000000000"] },
      { ...vaultC, functionName: "pendingOwner" },
    ],
    query: { enabled: !!VAULT, refetchInterval: 3000 },
  });
  if (!data) return { isLoading, error, refetch, state: undefined };
  const [r, agent, agentExpiry, paused, owner, committedToday, reservedTotal, openRequests, available, rotator, merchantIds, balance, pendingOwner] = data;
  const rules: Rules = { approvalThreshold: r[0], hardCap: r[1], dailyCap: r[2], approvalTtl: BigInt(r[3]), maxOpenRequests: Number(r[4]) };
  return {
    isLoading,
    error,
    refetch,
    state: {
      rules,
      agent: agent as Address,
      agentExpiry: BigInt(agentExpiry),
      paused,
      owner: owner as Address,
      pendingOwner: pendingOwner as Address,
      committedToday,
      reservedTotal,
      openRequests,
      available,
      rotator: rotator as Address,
      merchantIds: merchantIds as readonly Hex[],
      balance,
    },
  };
}

export type VaultState = NonNullable<ReturnType<typeof useVaultState>["state"]>;

/** Chain time (anvil's clock can be moved in the demo), ticking locally between blocks. */
export function useChainNow(): number | undefined {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const { data } = useQuery({
    queryKey: ["chain-time"],
    queryFn: async () => {
      const b = await client!.getBlock();
      return { chain: Number(b.timestamp), local: Date.now() / 1000 };
    },
    enabled: !!client,
    refetchInterval: 5000,
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, []);
  void tick;
  return data ? Math.floor(data.chain + (Date.now() / 1000 - data.local)) : undefined;
}

export type VaultLog = ReturnType<typeof parseEventLogs<typeof agentVaultAbi>>[number] & { timestamp?: number };

/** Every vault event since deployment, read straight from the chain (no indexer). */
export function useVaultLogs() {
  const client = usePublicClient({ chainId: CHAIN_ID });
  return useQuery({
    queryKey: ["vault-logs"],
    queryFn: async (): Promise<VaultLog[]> => {
      const head = await client!.getBlockNumber();
      const out: VaultLog[] = [];
      const step = CHAIN_ID === 31337 ? 50_000n : 2_000n;
      for (let from = DEPLOY_BLOCK; from <= head; from += step) {
        const to = from + step - 1n > head ? head : from + step - 1n;
        const raw = await client!.getLogs({ address: VAULT, fromBlock: from, toBlock: to });
        out.push(...parseEventLogs({ abi: agentVaultAbi, logs: raw }));
      }
      // timestamps for the newest 100 blocks we show
      const blocks = [...new Set(out.slice(-100).map((l) => l.blockNumber))];
      const ts = new Map<bigint, number>();
      await Promise.all(
        blocks.map(async (n) => {
          const b = await client!.getBlock({ blockNumber: n });
          ts.set(n, Number(b.timestamp));
        }),
      );
      return out.map((l) => ({ ...l, timestamp: ts.get(l.blockNumber) }));
    },
    enabled: !!client && !!VAULT,
    refetchInterval: 3000,
  });
}

/** Owner-only write helper with receipt wait and query refresh. */
export function useVaultWrite() {
  const { writeContractAsync, isPending } = useWriteContract();
  const client = usePublicClient({ chainId: CHAIN_ID });
  const qc = useQueryClient();
  const [error, setError] = useState<string | undefined>();
  async function write(functionName: string, args: readonly unknown[] = []) {
    setError(undefined);
    try {
      const hash = await writeContractAsync({
        ...vaultC,
        address: VAULT!,
        functionName: functionName as never,
        args: args as never,
      } as never);
      await client!.waitForTransactionReceipt({ hash });
      await qc.invalidateQueries();
      return hash;
    } catch (err) {
      const msg = err instanceof Error ? (err as { shortMessage?: string }).shortMessage ?? err.message : String(err);
      setError(msg.split("\n")[0]);
      return undefined;
    }
  }
  return { write, isPending, error };
}

export function useIsOwner(state: VaultState | undefined) {
  const { address } = useAccount();
  return !!address && !!state && address.toLowerCase() === state.owner.toLowerCase();
}
