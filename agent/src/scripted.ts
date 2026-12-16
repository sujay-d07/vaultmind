import { ORIGIN } from "./catalog";
import { Task, type TaskResult } from "./task";

/**
 * Offline planner for demos and tests without an Anthropic API key. It is clearly labelled "scripted" everywhere
 * and makes the same buy() calls the model would, through the same guards. It does not pretend to reason.
 */
export async function runScriptedTask(question: string, opts: { withReport?: boolean; paperTrade?: boolean } = {}): Promise<TaskResult> {
  const task = new Task(question);
  const symbols = ["RELIANCE", "TCS"];
  const facts: string[] = [];
  for (const s of symbols) {
    const q = await task.runBuy({ url: `${ORIGIN.prices}/v1/quote?symbol=${s}`, reason: `Need ${s}'s current price and P/E to compare` });
    if (q.status === "ok") {
      const d = q.data as { priceInr: number; pe: number; change1mPct: number };
      facts.push(`${s}: ₹${d.priceInr} (P/E ${d.pe}, 1M ${d.change1mPct}%)`);
    }
  }
  for (const s of symbols) {
    await task.runBuy({ url: `${ORIGIN.news}/v1/headlines?symbol=${s}`, reason: `Check recent news on ${s}` });
  }
  let view = "";
  if (opts.withReport !== false) {
    const r = await task.runBuy({ url: `${ORIGIN.report}/v1/report?symbols=RELIANCE,TCS`, reason: "Premium side-by-side report to settle Reliance vs TCS" });
    if (r.status === "ok") view = (r.data as { view: string }).view;
    else facts.push(`Report not bought: ${r.status === "rejected" || r.status === "blocked" || r.status === "error" ? r.why : ""}`);
  }
  if (opts.paperTrade) {
    await task.runBuy({
      url: `${ORIGIN.trade}/v1/paper-order`,
      method: "POST",
      body: { symbol: "RELIANCE", side: "buy", qty: 10 },
      reason: "User asked to paper-trade the pick: 10 shares",
    });
  }
  const answer = `[scripted demo planner, no LLM] ${facts.join("; ")}.${view ? ` Report view: ${view}` : ""} Mock data, not investment advice.`;
  return task.finish(answer, "scripted");
}
