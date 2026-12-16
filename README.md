# VaultMind · Team Yin Yang

**An AI research agent with its own onchain wallet.** VaultMind pays per request for APIs and data out of an
`AgentVault` smart contract. The owner (Siddhi, in our demo) sets the rules once; the **contract** enforces them.
Small calls are paid automatically, bigger ones wait for her approval, and anything outside the rules is blocked
and logged onchain.

> PS-02 · AI agents with onchain wallets. Testnet only (local anvil or Base Sepolia), mock USDC, mocked market data.

```
 Siddhi (MetaMask, owner) ──approve / rules / freeze──▶  AgentVault (Solidity)  ──USDC──▶ registered merchant wallets
                                                            ▲   enforces caps, allowlist, approvals, key expiry
 Dashboard (Next.js) ──reads events (getLogs)───────────────┘
                                                            ▲ pay(merchantId, amount, requestId, reasonHash)
 Claude (Sonnet 5.5) ──buy(url, reason)──▶ Payment module (TS, viem) ──402?──▶ Seller APIs (Express, x402-style)
       never sees keys                      checks allowlist, origin,          verify Paid event onchain,
                                            payTo, /.well-known fingerprint,   single-use requestId,
                                            signature of the response          signed responses
 Rotator (separate key) ──rotateAgent only──▶ AgentVault
```

## Must-haves → where they live

| Hackathon must-have | Contract (onchain) | Agent / sellers | Dashboard |
|---|---|---|---|
| Agent holds its own testnet wallet | `AgentVault` holds the USDC; agent EOA holds gas only, capped `requestGasTopUp` / top-up on rotation | `agent/src/keys.ts` (key never reaches the model) | Agent key card (address, countdown) |
| Pays per request for APIs/data | `pay(merchantId, amount, requestId, reasonHash)` resolves the payee from the registry | `agent/src/payments.ts` handles HTTP 402 → pay → retry; `sellers/` issue 402s and verify `Paid` onchain | Ask VaultMind panel |
| **Onchain-enforced spend limits / allowlist** | `hardCap`, `dailyCap` (pending counts), per-merchant per-call + daily caps, merchant allowlist by ID, `PaymentBlocked` reasons | — | Spending rules card (editable by owner), Merchants card |
| **Human approval above a threshold** | Above `approvalThreshold` → escrowed `ApprovalRequested`, owner `approve` must match requestId + merchant + amount + reason hash exactly; `reject`; `expire` after TTL; max 3 open | Agent waits for the decision, then collects with the approval tx | Approvals card with reason (verified against the onchain hash) and countdown |
| **Log of every payment** | Events for paid / pending / approved / rejected / expired / blocked / key rotated / merchant flagged | `.dev/agent-events.jsonl` for offchain refusals (secret-free) | Activity log: chain events (no indexer) + agent refusals |

Extra safety from our design review (all built): instant **freeze** (`pause`) and **revoke**, **expiring agent key**,
**rotator key** that can only rotate (rate-limited, capped lifetime, owner-revocable), **1h timelock** on adding or
changing a merchant (tightening is instant), **merchant fingerprint** (`origin + wallet + signer`) stored onchain and
re-checked against `/.well-known/agent-payment.json` before every payment (mismatch → `flagMerchant` pauses it),
**poisoned 402** detection, unknown merchants **blocked onchain** and turned into an owner-review suggestion
(`requestMerchant`), **signed seller responses**, single-use request IDs, per-task tool-call / token / spend caps,
and ₹ / $ / € display at a **fixed, labelled demo rate**.

## Repo layout (pnpm monorepo)

| Path | What |
|---|---|
| `contracts/` | Foundry. `AgentVault.sol`, `MockUSDC.sol`, unit + fuzz + invariant tests, `Deploy.s.sol`, `Activate.s.sol` |
| `shared/` | TS shared by everything: ABIs (generated), deployments, merchant IDs, fingerprint, 402 protocol, currency |
| `agent/` | Claude agent (`llm.ts`), payment module (`payments.ts`), local API (`server.ts`), rotator, end-to-end demo |
| `sellers/` | 4 Express APIs (prices, news, premium report, paper trading) + a fake "Free Premium Data" API |
| `web/` | Next.js 15 + wagmi + RainbowKit dashboard |
| `scripts/` | `dev-up.sh`, `dev-down.sh`, `demo.sh`, `export-abis.sh`, `deploy-base-sepolia.sh`, `activate-merchants.sh` |

## Run it locally

Prereqs: Node 22, pnpm 10, Foundry (`forge`, `anvil`, `cast`).

```bash
pnpm install
pnpm contracts:test          # 46 Foundry tests incl. fuzz + invariants
pnpm demo                    # fresh anvil + deploy + sellers + Siddhi's story + 4 attacks, 10 checks
```

Interactive (four terminals):

```bash
pnpm dev:up                  # anvil on :8545, deploy, activate merchants, writes .dev/local.env
pnpm sellers                 # :4101-4104 (+ fake API on :4105)
pnpm agent                   # agent API on :4000 (scripted planner unless ANTHROPIC_API_KEY is set)
pnpm web                     # dashboard on http://localhost:3000
pnpm rotator                 # optional: rotate the agent key every 2 min
```

To act as Siddhi in the dashboard, import anvil account #0 (the local owner; public test key printed by `anvil`)
into MetaMask and add the network `http://127.0.0.1:8545`, chain id 31337. Without a wallet the dashboard is read-only.

To use Claude: `ant auth login` (or set `ANTHROPIC_API_KEY`) before `pnpm agent`. Model is pinned to
`claude-sonnet-5-5` with server-side refusal fallback; prompt version `vaultmind-research-v1`.

## Demo script (what `pnpm demo` shows)

1. Siddhi asks **"Reliance or TCS?"** → 2 quotes + 2 news calls are auto-paid (₹8.50 and ₹21.25 each).
2. The **₹1,530 premium report** goes to escrow; Siddhi approves; the agent collects it.
3. The agent places a **paper trade** (₹42.50 per order).
4. A second report → Siddhi **rejects**; escrow released.
5. **Poisoned 402** (payTo swapped to an attacker) → refused.
6. **Fake API** "Free Premium Data" → vault blocks `UnknownMerchant` onchain, owner gets a suggestion.
7. **Changed fingerprint** (seller's `/.well-known` wallet edited) → merchant paused onchain.
8. **Key rotation** → new key pays, old key is dead. **Expired key** → payment refused.

See [docs/DEMO.md](docs/DEMO.md) for the live walkthrough with the dashboard.

## Base Sepolia

Not deployed yet. `scripts/deploy-base-sepolia.sh` deploys with your funded key (`DRY_RUN=1` simulates). It refuses
anvil's public keys and needs the sellers' public https origins. Merchants become payable after the 1h timelock
(`scripts/activate-merchants.sh`). Then run the dashboard with `NEXT_PUBLIC_CHAIN_ID=84532`.

## Security notes

- Secrets only in env files (`.env.example` has placeholders; `.dev/` is git-ignored and holds only anvil test keys).
- The model only gets a `buy(url, method, body, reason)` tool. Deterministic code decides whether and how to pay.
- The vault is the authority: even if the agent server were compromised, it can only pay registered merchants
  within the caps, cannot change rules or merchants, and its key expires.
- `MockUSDC` has an open faucet: testnet only. Market data is mocked and labelled.
- Not audited. Hackathon code.

![Dashboard with a pending ₹1,530 approval](docs/screenshots/dashboard-approval.png)
