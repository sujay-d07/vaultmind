import { defineChain, type Address } from "viem";
import { baseSepolia } from "viem/chains";
import { deployments } from "@vaultmind/shared";

export const CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID ?? 31337);
export const RPC_URL =
  process.env.NEXT_PUBLIC_RPC_URL ?? (CHAIN_ID === 84532 ? "https://sepolia.base.org" : "http://127.0.0.1:8545");
export const AGENT_API = process.env.NEXT_PUBLIC_AGENT_API ?? "http://127.0.0.1:4000";

export const anvil = defineChain({
  id: 31337,
  name: "Anvil (local)",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

export const targetChain = CHAIN_ID === 84532 ? baseSepolia : anvil;

const dep = deployments[CHAIN_ID];
export const VAULT: Address | undefined = dep?.AgentVault;
export const USDC: Address | undefined = dep?.MockUSDC;
export const DEPLOY_BLOCK = BigInt(dep?.deployBlock ?? 0);

export function explorerTx(hash: string): string | undefined {
  return CHAIN_ID === 84532 ? `https://sepolia.basescan.org/tx/${hash}` : undefined;
}
