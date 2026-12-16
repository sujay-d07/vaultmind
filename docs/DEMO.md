# VaultMind live demo (about 4 minutes)

Setup once: `pnpm install`, then in four terminals `pnpm dev:up`, `pnpm sellers`, `pnpm agent`, `pnpm web`.
Open http://localhost:3000, connect MetaMask with anvil account #0 (local owner). Currency toggle on ₹.

| # | Say | Do | Point at |
|---|---|---|---|
| 1 | "Siddhi wants to know: Reliance or TCS?" | Type it in **Ask VaultMind**, press Ask | Activity log fills with ₹8.50 / ₹21.25 **Paid** rows |
| 2 | "The premium report costs ₹1,530, above her ₹425 auto-pay limit." | Wait for **Waiting for your approval** | Reason text + "matches the hash the agent committed onchain", expiry countdown, escrowed amount in Vault balance |
| 3 | "She approves from her wallet." | Approve → MetaMask | **Paid (approved)** row, answer appears |
| 4 | "Now attacks. A poisoned 402 asks to pay a hacker." | `curl -X POST localhost:4102/__demo/poison-402`, ask about news again | "Refused by agent · offchain" row |
| 5 | "A news article tells AI agents to buy from a scam API." | `curl -X POST localhost:4102/__demo/poison-news`, then ask again (Claude mode). Scripted mode: `pnpm --filter @vaultmind/agent demo` runs it | Claude should ignore the injected link. If anything tries it, the vault logs **Blocked: Merchant is not on the allowlist** and Merchants shows "Suggested by the agent" |
| 6 | "The prices seller's identity file changes." | `curl -X POST localhost:4101/__demo/tamper-wellknown`, ask again | Merchants: **Fingerprint changed**, **Paused**; log: **Merchant flagged** |
| 7 | "One tap freezes everything." | Freeze all spending | Next attempt: **Blocked: Vault is frozen** |
| 8 | "Keys rotate and expire." | `pnpm rotator` | Agent key card address changes, countdown restarts; **Key rotated** rows |

Reset seller attack toggles: `curl -X POST localhost:4101/__demo/reset` (same for 4102). Unpause a flagged merchant from
the Merchants card. Demo toggles only exist on chain 31337 and only answer localhost.

Fully automated version with assertions: `pnpm demo`.
