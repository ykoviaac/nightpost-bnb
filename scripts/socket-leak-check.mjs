#!/usr/bin/env node
import diagnosticsChannel from "node:diagnostics_channel";
import fs from "node:fs";
import path from "node:path";
import dns from "node:dns/promises";
import { setupMixTunnel, mixFetch } from "@nymproject/mix-fetch";

const PROTECTED_RPC_HOSTS = [
  "bsc-testnet-rpc.publicnode.com",
  "opbnb-testnet-rpc.publicnode.com",
  "bsc-megafuel-testnet.nodereal.io",
  "bsc-testnet.drpc.org",
  "97.rpc.thirdweb.com",
  "data-seed-prebsc-1-s1.bnbchain.org",
];

const EVIDENCE_DIR = path.resolve(process.cwd(), "evidence");
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

let currentPhase = "init";
const observedSockets = [];

const netChannel = diagnosticsChannel.channel("net.client.socket");
netChannel.subscribe((message) => {
  const sock = message?.socket;
  if (!sock) return;

  const record = {
    phase: currentPhase,
    timestamp: new Date().toISOString(),
    remoteAddress: null,
    remotePort: null,
    servername: sock.servername || null,
  };

  sock.once("connect", () => {
    record.remoteAddress = sock.remoteAddress || null;
    record.remotePort = sock.remotePort || null;
    record.servername = sock.servername || record.servername;
    observedSockets.push(record);
  });
});

async function resolveProtectedIps() {
  const ipMap = new Map();
  for (const host of PROTECTED_RPC_HOSTS) {
    try {
      const addrs = await dns.resolve4(host);
      for (const ip of addrs) {
        ipMap.set(ip, host);
      }
    } catch {
      // ignore DNS failures for unused hosts
    }
  }
  return ipMap;
}

async function rpcPost(fetchFn, url, method, params = []) {
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return { status: res.status, json: await res.json() };
}

async function main() {
  console.log("=== Nightpost Node net.client.socket Leak Audit ===");
  const protectedIpToHost = await resolveProtectedIps();
  console.log("Resolved " + protectedIpToHost.size + " IPv4 addresses across " + PROTECTED_RPC_HOSTS.length + " protected RPC hosts.");

  currentPhase = "nym-bootstrap";
  const t0 = performance.now();
  await setupMixTunnel();
  const setupMs = Math.round(performance.now() - t0);
  console.log("Nym tunnel ready in " + setupMs + " ms");

  currentPhase = "guard-on-mixnet";
  const mixResults = [];
  const calls = [
    { name: "BSC eth_blockNumber", url: "https://bsc-testnet-rpc.publicnode.com", method: "eth_blockNumber", params: [] },
    { name: "BSC eth_chainId", url: "https://bsc-testnet-rpc.publicnode.com", method: "eth_chainId", params: [] },
    { name: "opBNB eth_blockNumber", url: "https://opbnb-testnet-rpc.publicnode.com", method: "eth_blockNumber", params: [] },
    {
      name: "MegaFuel pm_isSponsorable",
      url: "https://bsc-megafuel-testnet.nodereal.io",
      method: "pm_isSponsorable",
      params: [{ from: "0x0000000000000000000000000000000000000001", to: "0x000000000000000000000000000000000000dEaD", value: "0x0", data: "0x" }],
    },
  ];

  for (const c of calls) {
    const r = await rpcPost(mixFetch, c.url, c.method, c.params);
    mixResults.push({ name: c.name, url: c.url, status: r.status, result: r.json?.result ?? null });
    console.log("[Guard-ON mixFetch] " + c.name + ": HTTP " + r.status + " -> " + JSON.stringify(r.json?.result));
  }

  await new Promise((r) => setTimeout(r, 300));

  currentPhase = "guard-off-clearnet-control";
  const controlRes = await rpcPost(fetch, "https://bsc-testnet-rpc.publicnode.com", "eth_chainId", []);
  console.log("[Guard-OFF control fetch] BSC eth_chainId: HTTP " + controlRes.status + " -> " + controlRes.json?.result);
  await new Promise((r) => setTimeout(r, 300));

  const guardOnSockets = observedSockets.filter((s) => s.phase === "guard-on-mixnet");
  const guardOnLeaks = guardOnSockets.filter(
    (s) =>
      (s.remoteAddress && protectedIpToHost.has(s.remoteAddress)) ||
      (s.servername && PROTECTED_RPC_HOSTS.includes(s.servername.toLowerCase()))
  );

  const guardOffSockets = observedSockets.filter((s) => s.phase === "guard-off-clearnet-control");
  const guardOffDetected = guardOffSockets.filter(
    (s) =>
      (s.remoteAddress && protectedIpToHost.has(s.remoteAddress)) ||
      (s.servername && PROTECTED_RPC_HOSTS.includes(s.servername.toLowerCase()))
  );

  const proof = {
    generatedAt: new Date().toISOString(),
    nodeVersion: process.version,
    channel: "net.client.socket",
    tunnelSetupMs: setupMs,
    protectedRpcHosts: PROTECTED_RPC_HOSTS,
    guardOnMixnetPhase: {
      rpcCallsExecuted: mixResults.length,
      rpcResults: mixResults,
      totalSocketsOpened: guardOnSockets.length,
      directRpcLeaksDetected: guardOnLeaks.length,
      leakedSockets: guardOnLeaks,
      verdict: guardOnLeaks.length === 0 ? "PASS_ZERO_LEAKS" : "FAIL_LEAK_DETECTED",
    },
    guardOffControlPhase: {
      controlRpcUrl: "https://bsc-testnet-rpc.publicnode.com",
      controlHttpStatus: controlRes.status,
      totalSocketsOpened: guardOffSockets.length,
      directRpcSocketsCaught: guardOffDetected.length,
      caughtSockets: guardOffDetected,
      verdict: guardOffDetected.length > 0 ? "PASS_DETECTOR_VERIFIED" : "FAIL_DETECTOR_BLIND",
    },
    bootstrapSocketsCount: observedSockets.filter((s) => s.phase === "nym-bootstrap").length,
    allObservedSockets: observedSockets,
  };

  const outPath = path.join(EVIDENCE_DIR, "socket-leak-proof.json");
  fs.writeFileSync(outPath, JSON.stringify(proof, null, 2) + "\n");
  console.log("Saved " + outPath);
  console.log("Guard-ON leaks: " + guardOnLeaks.length + " | Guard-OFF control caught: " + guardOffDetected.length);

  const passed = guardOnLeaks.length === 0 && guardOffDetected.length > 0;
  console.log("=== SOCKET LEAK CHECK VERDICT:", passed ? "PASS" : "FAIL", "===");
  process.exit(passed ? 0 : 1);
}

main().catch((err) => {
  console.error("SOCKET LEAK CHECK ERROR:", err);
  process.exit(1);
});
