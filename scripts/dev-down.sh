#!/usr/bin/env bash
# Stop the anvil started by dev-up.sh.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
if [[ -f "$PID_FILE" ]]; then
  pid="$(cat "$PID_FILE")"
  if kill -0 "$pid" 2>/dev/null; then kill "$pid"; echo "stopped anvil (pid $pid)"; else echo "anvil (pid $pid) was not running"; fi
  rm -f "$PID_FILE"
else
  echo "no anvil pid file; nothing to stop"
fi
