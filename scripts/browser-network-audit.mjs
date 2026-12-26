#!/usr/bin/env node
/**
 * Nightpost Outside Browser CDP Network Audit + Real Gateway-Blocked Disconnect Test
 *
 * Uses playwright-core + local Chromium/Chrome with Chrome DevTools Protocol (CDP)
 * to capture EVERY HTTP and WebSocket request emitted by the browser during:
 *   1. Live Nym Session: loads Nightpost (dist/ via vite preview), connects Nym tunnel
 *      in-browser, polls watched BSC Testnet wallets over Nym, and asserts ZERO direct
 *      browser requests to any protected BNB/opBNB/MegaFuel RPC host.
 *   2. Real Gateway-Blocked Disconnect Test: opens a fresh browser context with
 *      validator.nymtech.net and wss://*:9001 blocked at the network layer, clicks
 *      "Connect Nym Tunnel" and attempts to poll wallets, proving Nightpost fails closed
 *      with ZERO clearnet fallback requests to any RPC host.
 *
 * Writes: evidence/browser-network-log.json
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright-core");
} catch {
  playwright = require("/usr/local/lib/pnpm/5/.pnpm/playwright-core@1.59.1/node_modules/playwright-core/index.js");
}

const CHROME_PATH = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const PORT = Number(process.env.PREVIEW_PORT || 4179);
const BASE_URL = "http://127.0.0.1:" + PORT;
const EVIDENCE_DIR = path.resolve(process.cwd(), "evidence");
fs.mkdirSync(EVIDENCE_DIR, { recursive: true });

const PROTECTED_RPC_PATTERNS = [
  "bnbchain.org",
  "publicnode.com",
  "drpc.org",
  "thirdweb.com",
  "nodereal.io",
  "zan.top",
];

function isProtectedHost(urlStr) {
  try {
    const h = new URL(urlStr).host.toLowerCase();
    return PROTECTED_RPC_PATTERNS.some((p) => h.includes(p));
  } catch {
    return false;
  }
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("Preview server did not start at " + url);
}

async function main() {
  console.log("=== Nightpost Chromium CDP Network Audit & Real Disconnect Test ===");
  const server = spawn("npx", ["vite", "preview", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"], {
    cwd: process.cwd(),
    stdio: ["ignore", "pipe", "pipe"],
  });

  let browser;
  try {
    await waitForServer(BASE_URL);
    console.log("Preview server ready at " + BASE_URL);

    browser = await playwright.chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox"],
    });

    // --- PART 1: Live Nym Browser Session ---
    const liveContext = await browser.newContext();
    const livePage = await liveContext.newPage();
    const liveCdp = await liveContext.newCDPSession(livePage);
    await liveCdp.send("Network.enable");
    await liveCdp.send("Target.setAutoAttach", {
      autoAttach: true,
      waitForDebuggerOnStart: false,
      flatten: true,
    });
    liveCdp.on("Target.attachedToTarget", async ({ sessionId }) => {
      try {
        await liveCdp.send("Network.enable", {}, sessionId);
      } catch {}
    });

    const liveRequests = [];
    const liveWebSockets = [];

    liveCdp.on("Network.requestWillBeSent", (evt) => {
      liveRequests.push({
        timestamp: new Date().toISOString(),
        method: evt.request.method,
        url: evt.request.url,
        host: (() => { try { return new URL(evt.request.url).host; } catch { return evt.request.url; } })(),
        type: evt.type || "Other",
        isProtectedRpcHost: isProtectedHost(evt.request.url),
      });
    });

    liveCdp.on("Network.webSocketCreated", (evt) => {
      liveWebSockets.push({
        timestamp: new Date().toISOString(),
        url: evt.url,
        host: (() => { try { return new URL(evt.url).host; } catch { return evt.url; } })(),
        isProtectedRpcHost: isProtectedHost(evt.url),
      });
    });

    await livePage.goto(BASE_URL, { waitUntil: "networkidle" });
    console.log("Loaded Nightpost in Chromium. Connecting Nym tunnel...");

    await livePage.getByRole("button", { name: /Connect Nym Tunnel/i }).click();
    await livePage.getByText(/Nym Tunnel Connected/i).waitFor({ timeout: 60000 });
    const connectedBadgeText = await livePage.getByText(/Nym Tunnel Connected/i).textContent();
    console.log("In-browser Nym tunnel connected:", connectedBadgeText);

    // Switch to Private Watcher & Isolation tab and poll all wallets over Nym
    await livePage.getByRole("button", { name: /Private Watcher/i }).click();
    const pollBtn = livePage.getByRole("button", { name: /Poll All Wallets/i });
    await pollBtn.waitFor({ timeout: 10000 });
    await pollBtn.click();
    // Wait until at least one polled block number renders in the watcher
    await livePage.getByText(/Block #/i).first().waitFor({ timeout: 60000 });
    console.log("In-browser Private Watcher polled live BSC Testnet blocks over Nym!");

    // Switch to BNB Stack & Nym tab and trigger opBNB + MegaFuel over Nym
    await livePage.getByRole("button", { name: /BNB Stack/i }).click();
    await livePage.getByRole("button", { name: /Watch opBNB over Nym/i }).click();
    await livePage.getByText(/0x15eb/i).waitFor({ timeout: 45000 });
    await livePage.getByRole("button", { name: /Probe MegaFuel over Nym/i }).click();
    await livePage.getByText(/pm_isSponsorable responded/i).waitFor({ timeout: 45000 });
    console.log("In-browser opBNB Testnet & MegaFuel probes succeeded over Nym!");

    await liveContext.close();

    // --- PART 2: Real Gateway-Blocked Disconnect Test ---
    const blockedContext = await browser.newContext();
    const blockedPage = await blockedContext.newPage();
    const blockedCdp = await blockedContext.newCDPSession(blockedPage);
    await blockedCdp.send("Network.enable");

    const blockedRequests = [];
    const blockedWebSockets = [];

    blockedCdp.on("Network.requestWillBeSent", (evt) => {
      blockedRequests.push({
        timestamp: new Date().toISOString(),
        method: evt.request.method,
        url: evt.request.url,
        host: (() => { try { return new URL(evt.request.url).host; } catch { return evt.request.url; } })(),
        type: evt.type || "Other",
        isProtectedRpcHost: isProtectedHost(evt.request.url),
      });
    });

    blockedCdp.on("Network.webSocketCreated", (evt) => {
      blockedWebSockets.push({
        timestamp: new Date().toISOString(),
        url: evt.url,
        host: (() => { try { return new URL(evt.url).host; } catch { return evt.url; } })(),
        isProtectedRpcHost: isProtectedHost(evt.url),
      });
    });

    // Block Nym validator directory & gateway bootstrap at the context (main + worker) network layer
    await blockedContext.route("**/*nymtech.net/**", (route) => route.abort("failed"));
    await blockedContext.route("**/*:9001/**", (route) => route.abort("failed"));

    await blockedPage.goto(BASE_URL, { waitUntil: "networkidle" });
    await blockedPage.getByRole("button", { name: /Connect Nym Tunnel/i }).click();
    let failClosedBadge = "Connecting/Blocked (Fail-Closed Active)";
    try {
      await blockedPage.getByText(/Tunnel Down/i).waitFor({ timeout: 20000 });
      failClosedBadge = (await blockedPage.getByText(/Tunnel Down/i).textContent()) || failClosedBadge;
    } catch {
      failClosedBadge = ((await blockedPage.locator(".tunnel-controls").textContent()) || failClosedBadge).trim();
    }
    console.log("Real gateway-blocked disconnect state reached:", failClosedBadge);

    // Attempt to poll wallets while Nym gateway is blocked — must fail closed with 0 clearnet RPC requests
    await blockedPage.getByRole("button", { name: /Private Watcher/i }).click();
    await blockedPage.getByRole("button", { name: /Poll All Wallets/i }).click();
    await blockedPage.waitForTimeout(2500);

    await blockedContext.close();

    const liveDirectRpcLeaks = [
      ...liveRequests.filter((r) => r.isProtectedRpcHost),
      ...liveWebSockets.filter((w) => w.isProtectedRpcHost),
    ];
    const blockedDirectRpcLeaks = [
      ...blockedRequests.filter((r) => r.isProtectedRpcHost),
      ...blockedWebSockets.filter((w) => w.isProtectedRpcHost),
    ];

    const uniqueLiveHosts = [...new Set([...liveRequests.map((r) => r.host), ...liveWebSockets.map((w) => w.host)].filter(Boolean))];
    const uniqueBlockedHosts = [...new Set([...blockedRequests.map((r) => r.host), ...blockedWebSockets.map((w) => w.host)].filter(Boolean))];

    const artifact = {
      generatedAt: new Date().toISOString(),
      chromePath: CHROME_PATH,
      appUrl: BASE_URL,
      liveNymSession: {
        connectedBadgeText,
        verifiedInBrowserFlows: [
          "Nym mix-fetch WASM tunnel setup",
          "BSC Testnet Private Watcher Multicall3 poll over Nym",
          "opBNB Testnet (chainId 0x15eb) watch over Nym",
          "BNB MegaFuel pm_isSponsorable over Nym",
        ],
        totalHttpRequests: liveRequests.length,
        totalWebSockets: liveWebSockets.length,
        uniqueHostsContactedDirectly: uniqueLiveHosts,
        directProtectedRpcLeaks: liveDirectRpcLeaks.length,
        verdict: liveDirectRpcLeaks.length === 0 && uniqueLiveHosts.includes("validator.nymtech.net") ? "PASS_ZERO_RPC_LEAKS" : "FAIL",
        webSockets: liveWebSockets,
        httpRequests: liveRequests,
      },
      gatewayBlockedDisconnectTest: {
        blockedPatterns: ["**/*nymtech.net/**", "**/*:9001/**"],
        observedUiState: failClosedBadge,
        totalHttpRequests: blockedRequests.length,
        totalWebSockets: blockedWebSockets.length,
        uniqueHostsContactedDirectly: uniqueBlockedHosts,
        directProtectedRpcFallbackLeaks: blockedDirectRpcLeaks.length,
        verdict: blockedDirectRpcLeaks.length === 0 ? "PASS_FAIL_CLOSED_VERIFIED" : "FAIL_CLEARNET_FALLBACK",
        httpRequests: blockedRequests,
      },
    };

    const outPath = path.join(EVIDENCE_DIR, "browser-network-log.json");
    fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2) + "\n");
    console.log("Saved " + outPath);
    console.log("Live session direct RPC leaks: " + liveDirectRpcLeaks.length + " | Unique hosts: " + uniqueLiveHosts.join(", "));
    console.log("Gateway-blocked fallback leaks: " + blockedDirectRpcLeaks.length);

    const passed = liveDirectRpcLeaks.length === 0 && uniqueLiveHosts.includes("validator.nymtech.net") && blockedDirectRpcLeaks.length === 0;
    console.log("=== BROWSER CDP AUDIT VERDICT:", passed ? "PASS" : "FAIL", "===");
    process.exit(passed ? 0 : 1);
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.kill("SIGTERM");
  }
}

main().catch((err) => {
  console.error("BROWSER CDP AUDIT ERROR:", err);
  process.exit(1);
});
