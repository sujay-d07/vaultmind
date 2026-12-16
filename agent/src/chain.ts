import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { agentVaultAbi, merchantId } from "@vaultmind/shared";
import { config } from "./config";

export const chain = defineChain({
  id: config.chainId,
  name: config.chainId === 31337 ? "Anvil" : config.chainId === 84532 ? "Base Sepolia" : `Chain ${config.chainId}`,
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [config.rpcUrl] } },
});

export const publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) }) as PublicClient;

export function walletFor(account: PrivateKeyAccount) {
  return createWalletClient({ account, chain, transport: http(config.rpcUrl) });
}

export type OnchainMerchant = {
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

export async function readMerchant(name: string): Promise<OnchainMerchant> {
  const m = await publicClient.readContract({
    address: config.vault,
    abi: agentVaultAbi,
    functionName: "merchant",
    args: [merchantId(name)],
  });
  return m as OnchainMerchant;
}
