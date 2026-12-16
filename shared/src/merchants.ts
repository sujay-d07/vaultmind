import { hexToString, stringToHex, type Hex } from "viem";

/** Merchant IDs are short ASCII names packed into bytes32 (matches Solidity `bytes32("prices")`). */
export function merchantId(name: string): Hex {
  if (!/^[a-z0-9-]{1,31}$/.test(name)) throw new Error(`invalid merchant name: ${name}`);
  return stringToHex(name, { size: 32 });
}

export function merchantName(id: Hex): string {
  return hexToString(id, { size: 32 }).replace(/\0+$/, "");
}

/** The four demo sellers and their local ports. */
export const DEMO_MERCHANTS = [
  { name: "prices", label: "Market Prices API", port: 4101 },
  { name: "news", label: "Market News API", port: 4102 },
  { name: "report", label: "Premium Research Report", port: 4103 },
  { name: "trade", label: "Paper Trading Desk", port: 4104 },
] as const;

export type DemoMerchantName = (typeof DEMO_MERCHANTS)[number]["name"];
