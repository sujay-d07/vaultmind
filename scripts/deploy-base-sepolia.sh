#!/usr/bin/env bash
# Deploy AgentVault + MockUSDC to Base Sepolia (84532). Spends testnet ETH from PRIVATE_KEY.
# Required env: PRIVATE_KEY, BASE_SEPOLIA_RPC, AGENT, ROTATOR, and <M>_WALLET / <M>_SIGNER / <M>_ORIGIN for
# M in PRICES NEWS REPORT TRADE (the sellers' public https origins). Optional: OWNER (your MetaMask address;
# ownership is offered with a 2-step transfer you accept from the dashboard or cast), BASESCAN_API_KEY,
# DRY_RUN=1 (simulate only). Merchants activate after the 1h timelock: run scripts/activate-merchants.sh then.
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"
need forge; need cast
missing=()
for v in PRIVATE_KEY BASE_SEPOLIA_RPC AGENT ROTATOR PRICES_WALLET PRICES_SIGNER PRICES_ORIGIN NEWS_WALLET NEWS_SIGNER NEWS_ORIGIN \
  REPORT_WALLET REPORT_SIGNER REPORT_ORIGIN TRADE_WALLET TRADE_SIGNER TRADE_ORIGIN; do
  [[ -n "${!v:-}" ]] || missing+=("$v")
done
if (( ${#missing[@]} )); then echo "error: missing env: ${missing[*]}" >&2; exit 1; fi
chain="$(cast chain-id --rpc-url "$BASE_SEPOLIA_RPC")"
[[ "$chain" == "84532" ]] || { echo "error: RPC reports chain $chain, expected 84532" >&2; exit 1; }
cd "$ROOT/contracts"
export PRIVATE_KEY AGENT ROTATOR
if [[ "${DRY_RUN:-}" == "1" ]]; then
  forge script script/Deploy.s.sol:Deploy --rpc-url "$BASE_SEPOLIA_RPC"; exit 0
fi
args=(--rpc-url "$BASE_SEPOLIA_RPC" --broadcast --slow)
[[ -n "${BASESCAN_API_KEY:-}" ]] && args+=(--verify --verifier etherscan --etherscan-api-key "$BASESCAN_API_KEY" --chain 84532)
forge script script/Deploy.s.sol:Deploy "${args[@]}"
bash "$ROOT/scripts/export-abis.sh"
cat "$ROOT/deployments/84532.json"; echo
