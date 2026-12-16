import { randomUUID } from "node:crypto";
import { formatUsdc } from "@vaultmind/shared";
import { buy, type BuyInput, type BuyResult } from "./payments";
import { events } from "./events";
import { config } from "./config";

export type ToolStep = { input: BuyInput; result: BuyResult };
export type TaskResult = { taskId: string; mode: "llm" | "scripted"; answer: string; steps: ToolStep[]; spent: string };

/** Shared per-task state + guarded tool execution used by both the LLM loop and the scripted planner. */
export class Task {
  readonly taskId = randomUUID();
  readonly steps: ToolStep[] = [];
  private ctx = { taskId: this.taskId, spent: 0n };

  constructor(readonly question: string) {
    events.push({ taskId: this.taskId, type: "task_started", detail: `“${question.slice(0, 200)}” (${config.mode} mode)` });
  }

  get spent() {
    return this.ctx.spent;
  }

  async runBuy(input: BuyInput): Promise<BuyResult> {
    if (this.steps.length >= config.maxToolCalls) {
      events.push({ taskId: this.taskId, type: "guard_tripped", detail: `tool-call cap (${config.maxToolCalls}) reached` });
      const result: BuyResult = { status: "blocked", why: "tool-call cap for this task reached" };
      this.steps.push({ input, result });
      return result;
    }
    events.push({ taskId: this.taskId, type: "tool_call", reason: input.reason, detail: `buy ${input.method ?? "GET"} ${input.url}` });
    const result = await buy(input, this.ctx);
    this.steps.push({ input, result });
    return result;
  }

  finish(answer: string, mode: "llm" | "scripted"): TaskResult {
    events.push({ taskId: this.taskId, type: "task_finished", detail: `spent ${formatUsdc(this.ctx.spent)} in ${this.steps.length} tool call(s)` });
    return { taskId: this.taskId, mode, answer, steps: this.steps, spent: this.ctx.spent.toString() };
  }
}

/** Compact, model-safe view of a tool result (no keys, bounded size). */
export function toolResultText(r: BuyResult): string {
  const s = JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? formatUsdc(v) : v));
  return s.length > 6000 ? `${s.slice(0, 6000)}…(truncated)` : s;
}
