import { config } from "./config";
import { runLlmTask } from "./llm";
import { runScriptedTask } from "./scripted";
import type { TaskResult } from "./task";

export async function runTask(question: string, opts: { paperTrade?: boolean } = {}): Promise<TaskResult> {
  if (config.mode === "llm") return runLlmTask(question);
  return runScriptedTask(question, { paperTrade: opts.paperTrade ?? /paper|trade|buy \d+/i.test(question) });
}
