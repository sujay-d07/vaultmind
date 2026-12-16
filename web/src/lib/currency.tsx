"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import { formatMoney, type Currency } from "@vaultmind/shared";

const Ctx = createContext<{ currency: Currency; setCurrency: (c: Currency) => void }>({ currency: "INR", setCurrency: () => {} });

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const [currency, setCurrency] = useState<Currency>("INR");
  return <Ctx.Provider value={{ currency, setCurrency }}>{children}</Ctx.Provider>;
}

export function useCurrency() {
  return useContext(Ctx);
}

export function useMoney() {
  const { currency } = useContext(Ctx);
  return (amount: bigint) => formatMoney(amount, currency);
}
