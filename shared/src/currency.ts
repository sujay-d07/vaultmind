/** Display-only conversion. Every amount onchain is USDC (6 decimals). Rates are fixed and labelled as such. */
export type Currency = "INR" | "USD" | "EUR";

export const DEMO_RATES: Record<Currency, number> = { USD: 1, INR: 85, EUR: 0.92 };
export const DEMO_RATE_LABEL = "Fixed demo rate (1 USDC = ₹85 = €0.92), not a live price";

const SYMBOL: Record<Currency, string> = { USD: "$", INR: "₹", EUR: "€" };

export const USDC_DECIMALS = 6;

export function usdcToNumber(amount: bigint): number {
  return Number(amount) / 10 ** USDC_DECIMALS;
}

export function formatMoney(amount: bigint, currency: Currency = "USD"): string {
  const v = usdcToNumber(amount) * DEMO_RATES[currency];
  const digits = currency === "INR" ? (v >= 100 ? 0 : 2) : 2;
  const locale = currency === "INR" ? "en-IN" : currency === "EUR" ? "de-DE" : "en-US";
  return `${SYMBOL[currency]}${v.toLocaleString(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function formatUsdc(amount: bigint): string {
  return `${usdcToNumber(amount).toLocaleString("en-US", { maximumFractionDigits: 6 })} USDC`;
}
