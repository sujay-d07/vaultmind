#!/usr/bin/env bash
# One-shot local end-to-end demo + integration check: fresh anvil, deploy, sellers, Siddhi's story and the attacks.
# Uses the scripted planner unless ANTHROPIC_API_KEY is set for the agent server (the demo script itself is scripted
# so its checks are deterministic).
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
bash "$ROOT/scripts/dev-down.sh" >/dev/null 2>&1 || true
bash "$ROOT/scripts/dev-up.sh"
started_sellers=""
if ! curl -s -o /dev/null http://127.0.0.1:4101/health; then
  (cd "$ROOT/sellers" && nohup npx tsx src/index.ts >"$RUN_DIR/sellers.log" 2>&1 & echo $! >"$RUN_DIR/sellers.pid")
  started_sellers=1
  for _ in $(seq 1 50); do curl -s -o /dev/null http://127.0.0.1:4101/health && break; sleep 0.2; done
fi
cleanup() { if [[ -n "$started_sellers" && -f "$RUN_DIR/sellers.pid" ]]; then kill "$(cat "$RUN_DIR/sellers.pid")" 2>/dev/null || true; rm -f "$RUN_DIR/sellers.pid"; fi; }
trap cleanup EXIT
(cd "$ROOT/agent" && env -u ANTHROPIC_API_KEY AGENT_MODE=scripted npx tsx src/demo.ts)
