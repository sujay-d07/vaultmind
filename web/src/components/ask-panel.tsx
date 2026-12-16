"use client";

import { useState } from "react";
import { formatMoney } from "@vaultmind/shared";
import { askAgent, useAgentStatus } from "@/lib/agent-api";
import { useCurrency } from "@/lib/currency";
import { Badge, Button, Card, ErrorText } from "./ui";

export function AskPanel() {
  const { data: status, isError } = useAgentStatus();
  const { currency } = useCurrency();
  const [q, setQ] = useState("Reliance or TCS?");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; spent: string; mode?: string } | undefined>();
  const [error, setError] = useState<string | undefined>();

  const ask = async () => {
    setBusy(true);
    setError(undefined);
    setAnswer(undefined);
    try {
      const r = await askAgent(q);
      setAnswer({ text: r.answer ?? "", spent: r.spent ?? "0", mode: r.mode });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Ask VaultMind"
      action={
        isError ? (
          <Badge tone="red">Agent offline</Badge>
        ) : status ? (
          <Badge tone={status.mode === "llm" ? "green" : "amber"}>{status.mode === "llm" ? `Claude · ${status.model}` : "Scripted demo planner (no API key)"}</Badge>
        ) : null
      }
    >
      <div className="flex gap-2">
        <input
          className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
          value={q}
          maxLength={500}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && ask()}
          aria-label="Question for the agent"
        />
        <Button disabled={busy || isError || q.trim().length < 3} onClick={ask}>{busy ? "Working…" : "Ask"}</Button>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        The agent pays for data from its vault. Watch payments land in the log; anything above your auto-pay limit appears under approvals.
      </p>
      {answer && (
        <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-800">
          <p className="whitespace-pre-wrap">{answer.text}</p>
          <p className="mt-2 text-xs text-slate-500">Spent on this question: {formatMoney(BigInt(answer.spent), currency)}</p>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
