import { useQuery } from "@tanstack/react-query";
import { AGENT_API } from "./target";

export type AgentEvent = {
  ts: number;
  type: string;
  taskId?: string;
  merchant?: string;
  amount?: string;
  requestId?: string;
  txHash?: string;
  reason?: string;
  detail: string;
};

export type AgentStatus = { mode: "llm" | "scripted"; model: string | null; busy: boolean; agentAddress?: string };

export function useAgentEvents() {
  return useQuery({
    queryKey: ["agent-events"],
    queryFn: async (): Promise<AgentEvent[]> => {
      const r = await fetch(`${AGENT_API}/events`, { cache: "no-store" });
      if (!r.ok) throw new Error(`agent API ${r.status}`);
      return (await r.json()) as AgentEvent[];
    },
    refetchInterval: 3000,
    retry: false,
  });
}

export function useAgentStatus() {
  return useQuery({
    queryKey: ["agent-status"],
    queryFn: async (): Promise<AgentStatus> => {
      const r = await fetch(`${AGENT_API}/status`, { cache: "no-store" });
      if (!r.ok) throw new Error(`agent API ${r.status}`);
      return (await r.json()) as AgentStatus;
    },
    refetchInterval: 3000,
    retry: false,
  });
}

export async function askAgent(question: string) {
  const r = await fetch(`${AGENT_API}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question }),
  });
  const body = (await r.json()) as { answer?: string; error?: string; mode?: string; spent?: string; steps?: unknown[] };
  if (!r.ok) throw new Error(body.error ?? `agent API ${r.status}`);
  return body;
}
