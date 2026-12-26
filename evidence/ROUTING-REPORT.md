# Nightpost — Live Nym Mixnet Routing Report

- **Generated (UTC):** 2026-12-26T20:27:21.716Z
- **Live App & Witness:** https://nightpost-bnb.netlify.app
- **Nym Mixnet Tunnel Setup:** 6996 ms
- **Packages Verified Live:** @nymproject/mix-fetch@3.1.2, @nymproject/mix-dns@0.3.7, @nymproject/mix-websocket@0.3.7

## 1. Outbound Flow Classification (Mixnet vs Clearnet)

| Route Class | Count | Justification |
|---|---:|---|
| mixnet | 24 | All BSC Testnet RPC, opBNB Testnet RPC, MegaFuel Paymaster, Witness RPC, Mix-DNS, and Mix-WebSocket traffic. |
| clearnet-bootstrap | 1 | Required Nym directory fetch (validator.nymtech.net) and entry gateway WebSocket bootstrap; entry gateway never sees destination RPC hosts or payloads. |
| clearnet-baseline | 17 | Explicit report-only direct baseline probes used strictly to prove IP change and measure latency overhead. Never used during normal Nightpost operation. |

## 2. Direct vs Mixnet Source IP Comparison

| Probe | Direct Clearnet IP | Nym Mixnet Exit IP | Changed? | Registered Nym exit_ipr? |
|---|---|---|---|---|
| Live Witness (/api/witness) | 2a09:bac5:bd79:1032::19d:184 | 128.127.180.150 | YES | YES (nodeId 2765, CA) |
| Independent Echo (api.ipify.org) | 104.28.228.251 | 128.127.180.150 | YES | Cross-checked against Witness |

- **Witness Receipt Hash:** e08808e1352b8fc3354f5e2a9d4903250365b8759986854b05c79bed5570793a (sha256-witness-digest)
- **Nym Exit Identity Key:** 6Rg6qQmaGwF4gRtc52B5FL4tUBgwUwFBAUY5TVBcMoSP

## 3. Bypass Detection, Fail-Closed Prevention & Extended Nym Transports

- **Fail-Closed Pre-Tunnel Guard:** PASS (protected RPC calls are rejected rather than falling back to clearnet when tunnel is not connected).
- **Mix-DNS (@nymproject/mix-dns):** PASS — resolved bsc-testnet-rpc.publicnode.com -> 104.20.24.117 in 8027 ms
- **Mix-WebSocket (@nymproject/mix-websocket):** PASS — live WSS eth_blockNumber = 0x8fce1cd (#150790605) in 2830 ms
- **Outside OS/Runtime Socket Audit:** See evidence/socket-leak-proof.json (Node net.client.socket guard-on vs guard-off control).
- **Outside Browser CDP Network Audit & Real Gateway-Blocked Disconnect Test:** See evidence/browser-network-log.json.

## 4. Latency Comparison (Setup, Cold, Warm across 5 Live Flows)

- **One-Time Nym Tunnel Setup:** 6996 ms

| Flow | Direct Median | Mixnet Cold | Mixnet Warm Median | Overhead (Warm - Direct) | Mixnet Success |
|---|---:|---:|---:|---:|---:|
| BSC Testnet eth_blockNumber | 40 ms | 2477 ms | 727 ms | +687 ms | 4/4 |
| BSC Testnet eth_getBalance (watch address) | 31 ms | 428 ms | 644 ms | +613 ms | 4/4 |
| BSC Testnet eth_call (Multicall3 getBlockNumber) | 24 ms | 753 ms | 708 ms | +684 ms | 4/4 |
| opBNB Testnet eth_blockNumber (chainId 5611) | 64 ms | 4857 ms | 673 ms | +609 ms | 4/4 |
| BNB MegaFuel pm_isSponsorable (Paymaster) | 227 ms | 6046 ms | 1015 ms | +788 ms | 4/4 |
