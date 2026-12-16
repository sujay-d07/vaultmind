import { DEMO_MERCHANTS } from "@vaultmind/shared";

/** Seller origins: localhost ports by default, or <M>_ORIGIN from env when the sellers are hosted publicly. */
export const ORIGIN: Record<string, string> = Object.fromEntries(
  DEMO_MERCHANTS.map((m) => [m.name, process.env[`${m.name.toUpperCase()}_ORIGIN`] ?? `http://localhost:${m.port}`]),
);

/** What the agent is told it can buy. URLs are data; the payment module re-checks everything onchain. */
export const CATALOG = [
  { merchant: "prices", url: `${ORIGIN.prices}/v1/quote?symbol={SYMBOL}`, method: "GET", price: "0.10 USDC", what: "latest quote + P/E for one NSE symbol" },
  { merchant: "news", url: `${ORIGIN.news}/v1/headlines?symbol={SYMBOL}`, method: "GET", price: "0.25 USDC", what: "recent headlines for one symbol" },
  { merchant: "report", url: `${ORIGIN.report}/v1/report?symbols={A},{B}`, method: "GET", price: "18 USDC (needs owner approval)", what: "premium side-by-side research report" },
  { merchant: "trade", url: `${ORIGIN.trade}/v1/paper-order`, method: "POST", price: "0.50 USDC per order", what: 'PAPER trade, body {"symbol":"TCS","side":"buy","qty":10}' },
] as const;
