#!/usr/bin/env bash
# Owner activates queued merchants whose 1h timelock has passed. Env: PRIVATE_KEY (owner), RPC_URL, VAULT_ADDRESS.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
need forge
: "${PRIVATE_KEY:?}" "${RPC_URL:?}" "${VAULT_ADDRESS:?}"
cd "$ROOT/contracts"
env VAULT="$VAULT_ADDRESS" forge script script/Activate.s.sol:Activate --rpc-url "$RPC_URL" --broadcast
