# Nightpost

**Private receiving desk for BNB Chain payments routed exclusively through the Nym mixnet — with per-wallet RPC operator isolation and live server-side Witness RPC verification.**

## Live Demo & Submission Links

| Resource | Link |
|---|---|
| Live App | https://nightpost-bnb.netlify.app |
| Live Witness RPC | https://nightpost-bnb.netlify.app/api/witness |
| Demo Video Player (narrated, 2:10) | https://nightpost-bnb.netlify.app/demo.html |
| Direct MP4 | https://nightpost-bnb.netlify.app/demo.mp4 |
| GitHub Repo | https://github.com/ykoviaac/nightpost-bnb |

- **Track:** BNB Privacy Hackathon — Nym: Network Privacy for Wallets, Apps and Agents
- **Network:** BNB Smart Chain Testnet (`chainId: 97 / 0x61`)

---

## Why Nightpost?

A merchant, freelancer, donation desk, or agent **receiving** payments on BNB Chain polls RPCs continuously for balances, `Transfer` logs, and receipts. Without network privacy, every poll links the payee's IP to every watched address and lets a single RPC provider cluster all of the payee's wallets together.

Nightpost solves the **receiver side**:
1. **URL-Encoded Payment Requests & Payer View:** Create shareable `tBNB` or `BEP-20` BSC Testnet payment links and inline SVG QR codes with zero backend storage. Payers can inspect or broadcast signed transactions (`eth_sendRawTransaction`) through the Nym mixnet using a local `viem` signer, or connect MetaMask (with honest clearnet-RPC disclosure).
2. **Fail-Closed Private Watcher (Multicall3):** Watches balances and BEP-20 `Transfer` logs exclusively through live `@nymproject/mix-fetch@3.1.2`, batching `getBlockNumber` + `getEthBalance` + `balanceOf` into a single Multicall3 (`0xcA11bde05977b3631167028862bE2a173976CA11`) round trip with 15s ±30% jittered polling. If the tunnel drops, polling refuses to run — **zero clearnet fallback**.
3. **Per-Wallet RPC Operator Isolation:** Each watched wallet is pinned to a separate verified BSC Testnet RPC endpoint from 6 verified operators, prioritizing 4 distinct legal entities first (Allnodes/PublicNode, dRPC, thirdweb, BNB Chain Foundation) and honestly flagging any organizational overlap beyond 4 wallets.
4. **Independent Server-Side Witness RPC (`/api/witness`):** A Netlify Function JSON-RPC proxy that forwards calls to BSC Testnet, records the arriving client IP, verifies it live against Nym's official exit directory (`https://validator.nymtech.net/api/v1/nym-nodes/described`, `exit_ipr: true`), and returns a timestamped SHA-256 Witness Receipt.
5. **Live 4-Part Routing Report (Exportable JSON):** Regenerates in-browser on demand — outbound flow ledger, same-endpoint direct vs mixnet IP proof, deliberate bypass negative control (Runtime Leak Guard + HTTP CSP `connect-src`), and separated setup / cold first-host / warm p50 & p95 latency across 4+ real BSC Testnet flows.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Nightpost Web App (React 19 + Vite, Netlify Static)"]
    UI["Request / Pay / Watch / Report UI"]
    SIGN["Local Signer (viem, in-memory)"]
    RT["routedFetch (Fail-Closed Exit)"]
    GUARD["Runtime Leak Guard + HTTP CSP connect-src"]
    UI --> RT
    SIGN --> RT
    RT --> GUARD
  end
  RT -- "@nymproject/mix-fetch 3.1.2" --> W["mix-tunnel Worker (smolmix-wasm, lazy-loaded)"]
  W -- "clearnet bootstrap" --> API["validator.nymtech.net"]
  W -- "wss :9001" --> GW["Nym Entry Gateway"]
  GW --> MIX["3-Hop Nym Mixnet"]
  MIX --> IPR["Nym IPR Exit Gateway (exit_ipr: true)"]
  IPR --> OP1["Allnodes PublicNode (Wallet A)"]
  IPR --> OP2["dRPC (Wallet B)"]
  IPR --> OP3["thirdweb RPC (Wallet C)"]
  IPR --> OP4["BNB Chain Dataseeds (Wallet D+)"]
  IPR --> WIT["Nightpost Witness RPC (/api/witness)"]
  OP1 & OP2 & OP3 & OP4 & WIT --> BSC[("BSC Testnet (chainId 97)")]
```

---

## Verified Live Benchmarks (No Simulation)

### 1. Live Deployed Witness RPC Verification (Dec 24, 2026 — `node scripts/verify-live.mjs`)
- **Frontend:** `https://nightpost-bnb.netlify.app` — HTTP 200, HTTP CSP `connect-src` verified
- **Witness RPC:** `https://nightpost-bnb.netlify.app/api/witness` — HTTP 200
- **Direct Echo IP:** `2a09:bac1:7680:350::401:5` (`isRegisteredNymExit: false`)
- **Direct `/api/witness` `eth_blockNumber` median (3 runs):** **76 ms** (`[179, 67, 76]`)
- **Nym Tunnel Setup (one-time):** **5,164 ms** (entry gateway `wss://nym-exit-be01.hermes-stakepool.de:9001/`)
- **Mixnet Cold First Call to `/api/witness`:** **5,162 ms**
- **Witness-Observed Nym Exit IP:** **`157.180.47.116`** — verified **`exit_ipr: true`** in `validator.nymtech.net` (Node #2620, `nym-exit-fi02.hermes-stakepool.de`, FI, v1.46.0)
- **Mixnet Warm `/api/witness` `eth_blockNumber` median (4 runs):** **842 ms** (`[849, 835, 921, 738]`)
- **Verified BSC Testnet Response:** Block `#150417816` (`0x8f73198`), `eth_chainId: 0x61`

### 1b. Live in-browser run on the deployed app (Dec 24, 2026 ~2:54–2:56 PM MST, headless Chrome)
- Tunnel setup: **7,472 ms** (another session: 8,203 ms)
- Watcher: **3/3 wallets polled through Nym**, pinned to PublicNode (Allnodes), dRPC and thirdweb — 3 distinct endpoints, 3 distinct legal operators
- Witness RPC: direct echo `2a09:bac5:bd7b:3296::50a:7c` → mixnet exit **`185.254.197.121`**, `exit_ipr: true` (node #3476)
- Warm mixnet p50 across 4 flows: **470–645 ms** vs direct baseline **68–79 ms**; deliberate bypass drill **BLOCKED**
- Payer: signed `eth_sendRawTransaction` reached BSC Testnet through Nym (node replied "insufficient funds" for the fresh unfunded burner)
- Note: Nym exits are occasionally silent (`ExitSilent`) or drop a connection; the app reports the error and never falls back to clearnet. Retrying opens a new route.

### 2. Multi-Flow BSC Testnet Reference Snapshot (Dec 24, 2026 — PublicNode, Node 24 + `@nymproject/mix-fetch@3.1.2`)
Tunnel setup: **5,902 ms** · Exit IP: `185.246.188.207` (`exit_ipr: true`) · Direct ipify: `104.28.196.252`

| BSC Testnet Flow | Direct Median (5 runs) | Mixnet First | Mixnet Warm p50 | Mixnet Warm Range | OK |
|---|---:|---:|---:|---:|---:|
| `eth_blockNumber` | 19 ms | 9,212 ms | 507 ms | 315–871 ms | 6/6 |
| `eth_getBalance` | 25 ms | 465 ms | 600 ms | 447–785 ms | 6/6 |
| `eth_getTransactionCount` | 25 ms | 464 ms | 671 ms | 511–919 ms | 6/6 |
| `eth_gasPrice` | 20 ms | 587 ms | 434 ms | 406–790 ms | 6/6 |
| `eth_call` (Multicall3) | 26 ms | 585 ms | 476 ms | 413–816 ms | 6/6 |
| `eth_sendRawTransaction` (signed burner) | 20 ms | 934 ms | 661 ms | 552–697 ms | 6/6 |

---

## Honest Threat Model & Privacy Boundaries

| Observer | Sees Without Nightpost | Sees With Nightpost |
|---|---|---|
| **BSC RPC Operator** | Payee IP + all watched wallets + poll timing | Nym exit IP + only the wallet pinned to it + poll timing |
| **Static Host (Netlify)** | Page visit IP | Page visit IP only; never wallet addresses or RPC calls |
| **Nym Entry Gateway** | n/a | Payee IP + Nym usage, never destination RPC hosts |
| **Nym Exit (IPR)** | n/a | Destination host & port; HTTPS RPC body is end-to-end TLS |
| **Witness RPC (`/api/witness`)** | n/a | Arriving exit IP + proof request (optional verification only) |
| **On-Chain Observers** | All transactions, addresses, amounts | **Unchanged — on-chain BSC Testnet data stays public** |

- **What Nym hides:** Your network IP from RPC operators and APIs, decorrelating network identity from queries.
- **What remains public / out of scope:** On-chain addresses, balances, and amounts remain public on BSC Testnet. Timing correlation between an incoming payment and the next poll is softened by ±30% jitter, not eliminated. Global passive adversaries are outside Nym's documented guarantees. Watching more than 4 wallets requires reusing BNB Chain Foundation as an organizational operator across its distinct dataseed hostnames.

---

## Operator pool note
ZAN (`api.zan.top/bsc-testnet`) was verified earlier on Dec 24, 2026 but by ~2:50 PM MST its public BSC Testnet endpoint rejected `eth_call` for unregistered accounts (HTTP 403). It was replaced by **thirdweb** (`https://97.rpc.thirdweb.com`), verified live for `eth_chainId = 0x61`, Multicall3 `eth_call` and `eth_getLogs`.

## How to run

### Prerequisites
- Node.js 20+ (verified on Node.js 24.24.0)
- npm 10+

### Environment variables
- None required for local development or live Nym routing.
- Optional (for Netlify Witness RPC HMAC receipts): `WITNESS_SIGNING_SECRET` (defaults to deterministic SHA-256 witness digest when unset).
- Optional (for `verify:live`): `NIGHTPOST_URL` (defaults to `https://nightpost-bnb.netlify.app`).

### One-command local start
```bash
npm install && npm run dev
```

### Run tests, build, and live Nym verification
```bash
npm test              # 22 unit & integration tests (Vitest)
npm run build         # TypeScript strict check + Vite production bundle
npm run verify:live   # Real @nymproject/mix-fetch -> live /api/witness + BSC Testnet proof
```

## Committed Live Verification Evidence & Full BNB/Nym Stack

Every claim in Nightpost is backed by reproducible scripts and committed live evidence in `evidence/`:

| Proof Artifact | Generator Script | What It Proves Live |
|---|---|---|
| [`evidence/ROUTING-REPORT.md`](evidence/ROUTING-REPORT.md) & [`routing-report.json`](evidence/routing-report.json) | `npm run report:routing` | All 4 mandatory Nym routing-report items: outbound flow ledger, Direct vs Mixnet IP via Witness (`exit_ipr: true`) + `ipify`, fail-closed + `@nymproject/mix-dns` + `@nymproject/mix-websocket`, and Direct vs Mixnet Cold/Warm latency across 5 live flows (BSC Testnet `eth_blockNumber`, `eth_getBalance`, Multicall3 `eth_call`, opBNB Testnet `eth_blockNumber`, and BNB MegaFuel `pm_isSponsorable`). Automated daily via [`.github/workflows/routing-report.yml`](.github/workflows/routing-report.yml). |
| [`evidence/socket-leak-proof.json`](evidence/socket-leak-proof.json) | `npm run audit:sockets` | Outside Node `net.client.socket` diagnostics-channel audit: **0 direct RPC sockets** in Guard-ON mixnet mode across BSC + opBNB + MegaFuel, paired with a Guard-OFF clearnet control run that proves the monitor catches direct RPC TCP sockets (**1 caught**). |
| [`evidence/browser-network-log.json`](evidence/browser-network-log.json) | `npm run audit:browser` | Outside headless Chromium CDP network log of a live Nightpost session (tunnel connect, Private Watcher BSC poll, opBNB watch, MegaFuel probe) proving **0 direct browser RPC requests**, plus a real gateway-blocked disconnect test (`validator.nymtech.net` & `:9001` blocked) proving **0 clearnet fallback requests**. |
| [`evidence/onchain-proof.json`](evidence/onchain-proof.json) | `npm run proof:onchain` | End-to-end BSC Testnet tBNB payment loop over `@nymproject/mix-fetch` (signing with `viem`, broadcasting via `eth_sendRawTransaction` over Nym, confirming on an isolated watcher operator over Nym, and capturing a Witness receipt). Uses a gitignored `.env.testnet` burner key — never commits secrets or fabricates hashes. |

### Signed Witness Receipts (Ed25519 / HMAC-SHA256)
- `/api/witness` supports **Ed25519** signed receipts when `WITNESS_ED25519_PRIVATE_KEY_PEM` (or `WITNESS_ED25519_PRIVATE_KEY_DER_B64`) is configured in Netlify, publishes its SPKI public key on `GET /api/witness?mode=pubkey`, and ships a pure WebCrypto verifier in `src/lib/witnessVerify.ts`.
- Supports BSC Testnet, opBNB Testnet (`?target=opbnb-publicnode`, `?target=opbnb-bnb`), and BNB MegaFuel (`?target=megafuel-testnet`).

### Verified BSC Testnet payment over Nym

- Funding (clearnet, deployer → Nightpost burner `0x310064eFa490FcFb8e52CD059D759e9d51A04263`, 0.02 tBNB, block 150792127, status success): [0xf558ae473616a8daf197d283be76c02d494189cc53f187727efb012ff3241210](https://testnet.bscscan.com/tx/0xf558ae473616a8daf197d283be76c02d494189cc53f187727efb012ff3241210)
- Nightpost payment broadcast with `eth_sendRawTransaction` over `@nymproject/mix-fetch` 3.1.2, then confirmed by reading the receipt over Nym from `data-seed-prebsc-1-s1.bnbchain.org` (block 150792308, status `0x1`, 0.0005 tBNB, self-transfer from the burner to itself): [0x2418f95440c9f637a3c1cb0da83c7bba2ab9c1b14f70edb498854a49e060f5b3](https://testnet.bscscan.com/tx/0x2418f95440c9f637a3c1cb0da83c7bba2ab9c1b14f70edb498854a49e060f5b3)
- Witness receipt for that confirmation, observed over Nym: IP `185.100.86.113`, registered Nym exit `true` (nodeId 2901, FI), receipt hash `cfac9edc02c9c1451bfa02ff937215efdee038900d50d6a117848eb71ee52369`. Details: [`evidence/onchain-proof.json`](evidence/onchain-proof.json).
