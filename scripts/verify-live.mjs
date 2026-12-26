import { setupMixTunnel, mixFetch, getTunnelState } from "@nymproject/mix-fetch";

const SITE_URL = process.env.NIGHTPOST_URL || "https://nightpost-bnb.netlify.app";
const WITNESS_URL = `${SITE_URL.replace(/\/$/, "")}/api/witness`;

function median(arr) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? Math.round(s[m]) : Math.round((s[m - 1] + s[m]) / 2);
}

async function timedRpc(fetchFn, url, method, params = []) {
  const t0 = performance.now();
  const res = await fetchFn(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  return { ms: Math.round(performance.now() - t0), status: res.status, json };
}

(async () => {
  console.log("=== Nightpost Live Deployment & Nym Mixnet Verification ===");
  console.log("Site URL:", SITE_URL);
  console.log("Witness URL:", WITNESS_URL);

  // 1. Verify frontend HTTP 200 & CSP header
  const homeRes = await fetch(SITE_URL);
  const csp = homeRes.headers.get("content-security-policy");
  console.log("Frontend HTTP:", homeRes.status, "| CSP present:", Boolean(csp));
  if (homeRes.status !== 200) throw new Error(`Frontend returned ${homeRes.status}`);

  // 2. Direct echo & direct RPC baseline against /api/witness
  const directEchoRes = await fetch(`${WITNESS_URL}?mode=echo`);
  const directEcho = await directEchoRes.json();
  console.log("Direct Witness Echo HTTP:", directEchoRes.status, "| Direct IP:", directEcho.witness?.observedIp, "| isRegisteredNymExit:", directEcho.witness?.isRegisteredNymExit);

  const directSamples = [];
  for (let i = 0; i < 3; i++) {
    const r = await timedRpc(fetch, WITNESS_URL, "eth_blockNumber");
    directSamples.push(r.ms);
  }
  console.log("Direct /api/witness eth_blockNumber (3 runs):", directSamples, "median:", median(directSamples), "ms");

  // 3. Setup REAL Nym Mixnet tunnel
  const tSetup = performance.now();
  await setupMixTunnel();
  const setupMs = Math.round(performance.now() - tSetup);
  console.log("Nym Tunnel Setup:", setupMs, "ms | state:", getTunnelState());

  // 4. Hit LIVE Netlify /api/witness THROUGH REAL NYM MIXNET
  const firstMix = await timedRpc(mixFetch, WITNESS_URL, "eth_blockNumber");
  console.log("Mixnet Cold First Call to /api/witness:", firstMix.ms, "ms | HTTP:", firstMix.status);
  console.log("Witness Observed Nym Exit IP:", firstMix.json.witness?.observedIp);
  console.log("Witness isRegisteredNymExit (exit_ipr):", firstMix.json.witness?.isRegisteredNymExit);
  console.log("Witness Nym Node:", JSON.stringify(firstMix.json.witness?.nymNode));
  console.log("BSC Testnet Block via Witness:", firstMix.json.result, "(" + parseInt(firstMix.json.result, 16) + ")");
  console.log("Witness Receipt Hash:", firstMix.json.witness?.receiptHash);

  const warmSamples = [];
  for (let i = 0; i < 4; i++) {
    const w = await timedRpc(mixFetch, WITNESS_URL, "eth_blockNumber");
    warmSamples.push(w.ms);
  }
  const chainIdCall = await timedRpc(mixFetch, WITNESS_URL, "eth_chainId");
  console.log("Mixnet Warm /api/witness eth_blockNumber (4 runs):", warmSamples, "median:", median(warmSamples), "ms");
  console.log("Mixnet /api/witness eth_chainId:", chainIdCall.json.result, "(" + chainIdCall.ms + " ms)");

  const ok =
    homeRes.status === 200 &&
    directEchoRes.status === 200 &&
    firstMix.status === 200 &&
    firstMix.json.witness?.isRegisteredNymExit === true &&
    firstMix.json.witness?.observedIp !== directEcho.witness?.observedIp &&
    chainIdCall.json.result === "0x61";

  console.log("\n=== VERDICT:", ok ? "PASS (100% LIVE NYM + WITNESS VERIFIED)" : "FAIL", "===");
  process.exit(ok ? 0 : 1);
})().catch((err) => {
  console.error("LIVE VERIFICATION ERROR:", err);
  process.exit(1);
});
