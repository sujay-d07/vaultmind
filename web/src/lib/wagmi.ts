import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import { injectedWallet, metaMaskWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConfig, http } from "wagmi";
import { RPC_URL, targetChain } from "./target";

const projectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID?.trim() || undefined;

const connectors = connectorsForWallets(
  [{ groupName: "Wallets", wallets: projectId ? [metaMaskWallet, injectedWallet, walletConnectWallet] : [injectedWallet] }],
  // RainbowKit requires a string; WalletConnect wallets are omitted unless a real id is set.
  { appName: "VaultMind", projectId: projectId ?? "no-walletconnect" },
);

export const wagmiConfig = createConfig({
  chains: [targetChain],
  connectors,
  transports: { [targetChain.id]: http(RPC_URL) } as Record<typeof targetChain.id, ReturnType<typeof http>>,
  ssr: true,
});
