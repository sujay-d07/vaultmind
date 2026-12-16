import express from "express";
import { config, envFile } from "./config";
import { events } from "./events";
import { runTask } from "./run";
import { currentAgentAccount } from "./keys";

/**
 * Local agent API for the dashboard. Binds to 127.0.0.1 only. Exposes questions in, answers + event log out.
 * Never returns keys. One task at a time (simple runaway guard).
 */
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "4kb" }));
const allowedOrigin = process.env.DASHBOARD_ORIGIN ?? "http://localhost:3000";
app.use((req, res, next) => {
  res.set("Access-Control-Allow-Origin", allowedOrigin);
  res.set("Access-Control-Allow-Headers", "content-type");
  res.set("Access-Control-Allow-Methods", "GET,POST");
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

let busy = false;

app.get("/status", (_req, res) => {
  let agentAddress: string | undefined;
  try {
    agentAddress = currentAgentAccount().address;
  } catch {
    agentAddress = undefined;
  }
  res.json({ mode: config.mode, model: config.mode === "llm" ? config.model : null, busy, agentAddress, vault: config.vault, chainId: config.chainId });
});

app.get("/events", (_req, res) => {
  res.json(events.recent());
});

app.post("/ask", async (req, res) => {
  const q = (req.body as { question?: unknown } | undefined)?.question;
  if (typeof q !== "string" || q.trim().length < 3 || q.length > 500) {
    res.status(400).json({ error: "question must be 3-500 characters" });
    return;
  }
  if (busy) {
    res.status(409).json({ error: "agent is busy with another task" });
    return;
  }
  busy = true;
  try {
    const result = await runTask(q.trim());
    res.json(JSON.parse(JSON.stringify(result, (_k, v) => (typeof v === "bigint" ? v.toString() : v))));
  } catch (err) {
    console.error("[agent] task failed:", err instanceof Error ? err.message : err);
    res.status(500).json({ error: "task failed; see agent logs" });
  } finally {
    busy = false;
  }
});

app.listen(config.port, "127.0.0.1", () => {
  console.log(`[agent] listening on http://127.0.0.1:${config.port} (${config.mode} mode${config.mode === "llm" ? `, ${config.model}` : ""}); env ${envFile ?? "(process env)"}`);
});
