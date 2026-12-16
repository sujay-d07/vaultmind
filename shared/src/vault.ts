/** Mirrors AgentVault enums. Keep in the same order as the Solidity definitions. */
export const BLOCK_REASONS = [
  "None",
  "UnknownMerchant",
  "MerchantPaused",
  "ZeroAmount",
  "OverHardCap",
  "OverMerchantPerCall",
  "OverMerchantDaily",
  "OverDailyCap",
  "TooManyOpenRequests",
  "InsufficientFunds",
  "VaultPaused",
] as const;

export const BLOCK_REASON_TEXT: Record<(typeof BLOCK_REASONS)[number], string> = {
  None: "",
  UnknownMerchant: "Merchant is not on the allowlist",
  MerchantPaused: "Merchant is paused",
  ZeroAmount: "Zero amount",
  OverHardCap: "Above the hard cap (cannot be approved)",
  OverMerchantPerCall: "Above this merchant's per-call cap",
  OverMerchantDaily: "Above this merchant's daily cap",
  OverDailyCap: "Above the vault's daily cap",
  TooManyOpenRequests: "Too many approval requests open",
  InsufficientFunds: "Vault does not have enough free USDC",
  VaultPaused: "Vault is frozen",
};

export const OUTCOMES = ["Paid", "Pending", "Blocked"] as const;
export const REQUEST_STATUS = ["None", "Pending", "Approved", "Rejected", "Expired"] as const;

export function blockReasonName(i: number): (typeof BLOCK_REASONS)[number] {
  return BLOCK_REASONS[i] ?? "None";
}
