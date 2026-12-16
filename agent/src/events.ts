import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { config } from "./config";

export type AgentEventType =
  | "task_started"
  | "task_finished"
  | "tool_call"
  | "payment_paid"
  | "payment_pending"
  | "payment_approved"
  | "payment_rejected"
  | "payment_blocked_onchain"
  | "payment_refused"
  | "merchant_flagged"
  | "merchant_requested"
  | "data_received"
  | "key_error"
  | "guard_tripped";

export type AgentEvent = {
  ts: number;
  type: AgentEventType;
  taskId?: string;
  merchant?: string;
  amount?: string; // USDC base units
  requestId?: string;
  txHash?: string;
  reason?: string; // the agent's stated reason (its hash is what goes onchain)
  detail: string;
};

/** Structured, secret-free event log: in memory for the API plus an append-only JSONL file. */
class EventLog {
  private events: AgentEvent[] = [];

  constructor(private readonly file: string) {
    mkdirSync(dirname(file), { recursive: true });
  }

  push(e: Omit<AgentEvent, "ts">): AgentEvent {
    const ev = { ts: Date.now(), ...e };
    this.events.push(ev);
    if (this.events.length > 500) this.events.shift();
    try {
      appendFileSync(this.file, JSON.stringify(ev) + "\n");
    } catch (err) {
      console.error("[agent] could not persist event:", err instanceof Error ? err.message : err);
    }
    const tag = e.type.padEnd(24);
    console.log(`[agent] ${tag} ${e.merchant ? `${e.merchant}: ` : ""}${e.detail}`);
    return ev;
  }

  recent(limit = 200): AgentEvent[] {
    return this.events.slice(-limit);
  }
}

export const events = new EventLog(config.eventsFile);
