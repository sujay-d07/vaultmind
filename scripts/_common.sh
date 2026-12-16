#!/usr/bin/env bash
# Shared helpers (sourced by the other scripts).
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export PATH="$HOME/.foundry/bin:$PATH"
RUN_DIR="$ROOT/.dev"
PID_FILE="$RUN_DIR/anvil.pid"
LOG_FILE="$RUN_DIR/anvil.log"
LOCAL_ENV="$RUN_DIR/local.env"
ANVIL_HOST="127.0.0.1"
ANVIL_PORT="8545"
ANVIL_RPC="http://$ANVIL_HOST:$ANVIL_PORT"
# Anvil's public test mnemonic. These keys are published everywhere: local chain only, never real funds.
ANVIL_MNEMONIC="test test test test test test test test test test test junk"

need() { command -v "$1" >/dev/null 2>&1 || { echo "error: '$1' not found in PATH" >&2; exit 1; }; }
anvil_key() { cast wallet private-key --mnemonic "$ANVIL_MNEMONIC" --mnemonic-index "$1"; }
addr_of() { cast wallet address --private-key "$1"; }
