import { encodeFunctionData, parseAbi } from "viem";
import { MULTICALL3_ADDRESS, VERIFIED_BSC_TESTNET_OPERATORS } from "./operators";
import {
  BypassDrillResult,
  FlowLedgerEntry,
  clearnetBaselineFetch,
  ensureTunnel,
  getFlowLedger,
  getTunnelStatus,
  routedFetch,
  runBypassDrill,
} from "./nymClient";
import { FlowLatencySummary, summarizeFlowLatency } from "./latency";

export interface WitnessNymNodeInfo {
  nodeId: number | null;
  identityKey: string | null;
  hostname: string | null;
  location: string | null;
  buildVersion: string | null;
  exitIpr: boolean;
  exitNr: boolean;
  entry: boolean;
}

export interface WitnessReceipt {
  observedIp: string;
  ipFamily: string;
  isRegisteredNymExit: boolean;
  nymNode: WitnessNymNodeInfo | null;
  directoryStatus: string;
  directoryTotalNodes: number;
  directoryTotalExitIpr: number;
  directoryFetchedAt: string | null;
  rpcTarget: string | null;
  rpcMethod: string | null;
  upstreamLatencyMs: number | null;
  timestamp: string;
  receiptHash: string;
  signatureType: string;
  signingStatus?: string;
  signature?: string | null;
  publicKeyPem?: string | null;
  publicKeyRawHex?: string | null;
}

export interface LiveWitnessProofResult {
  witnessUrl: string;
  directEcho: WitnessReceipt;
  mixnetRpcReceipt: WitnessReceipt;
  blockNumberHex: string | null;
  blockNumberDec: number | null;
  ipChanged: boolean;
  directLatencyMs: number;
  mixnetLatencyMs: number;
  capturedAt: string;
}

export interface LiveRoutingReport {
  generatedAt: string;
  mode: "live-browser-verification";
  chain: "BNB Smart Chain Testnet (chainId 97)";
  tunnelSetupMs: number | null;
  witnessProof: LiveWitnessProofResult;
  ipifyEcho: {
    directIp: string | null;
    mixnetIp: string | null;
    differs: boolean;
  };
  bypassDrill: BypassDrillResult;
  latencyFlows: FlowLatencySummary[];
  flowLedgerSnapshot: FlowLedgerEntry[];
}

export function getWitnessBaseUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/witness`;
  }
  return "/api/witness";
}

async function timedJsonRpc(
  fetchImpl: (url: string, opts: { method: string; headers: Record<string, string>; body: string; rpcMethod: string; purpose: string }) => Promise<Response>,
  url: string,
  method: string,
  params: unknown[],
  purpose: string
): Promise<{ ms: number; json: Record<string, unknown> }> {
  const t0 = performance.now();
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    rpcMethod: method,
    purpose,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { ms: Math.round(performance.now() - t0), json };
}

/**
 * Runs the server-side Witness RPC proof:
 * 1) Direct GET /api/witness?mode=echo (records visitor's real direct IP on same endpoint)
 * 2) Mixnet POST /api/witness with eth_blockNumber (forwarded to BSC Testnet; server records Nym exit IP
 *    and verifies exit_ipr: true against validator.nymtech.net)
 */
export async function runLiveWitnessProof(witnessUrl = getWitnessBaseUrl()): Promise<LiveWitnessProofResult> {
  await ensureTunnel();

  const tDirect = performance.now();
  const directRes = await clearnetBaselineFetch(`${witnessUrl}?mode=echo`, {
    method: "GET",
    purpose: "Direct echo baseline against Nightpost Witness RPC",
  });
  const directLatencyMs = Math.round(performance.now() - tDirect);
  const directJson = (await directRes.json()) as { witness: WitnessReceipt };

  const tMix = performance.now();
  const mixRes = await routedFetch(witnessUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
    rpcMethod: "eth_blockNumber",
    purpose: "Live Witness RPC proof through Nym mixnet",
  });
  const mixnetLatencyMs = Math.round(performance.now() - tMix);
  const mixJson = (await mixRes.json()) as { result?: string; witness: WitnessReceipt };

  const blockNumberHex = typeof mixJson.result === "string" ? mixJson.result : null;
  const blockNumberDec = blockNumberHex ? parseInt(blockNumberHex, 16) : null;

  return {
    witnessUrl,
    directEcho: directJson.witness,
    mixnetRpcReceipt: mixJson.witness,
    blockNumberHex,
    blockNumberDec,
    ipChanged:
      Boolean(directJson.witness?.observedIp) &&
      Boolean(mixJson.witness?.observedIp) &&
      directJson.witness.observedIp !== mixJson.witness.observedIp,
    directLatencyMs,
    mixnetLatencyMs,
    capturedAt: new Date().toISOString(),
  };
}

/**
 * Runs a full live 4-part Nym Routing Report in the browser:
 * - Tunnel setup (memoized if already up)
 * - Witness RPC direct vs mixnet IP proof + ipify echo check
 * - Deliberate bypass drill (negative control)
 * - 4 real BSC Testnet flows (eth_blockNumber, eth_getBalance, eth_gasPrice, Multicall3 eth_call)
 *   comparing direct baseline via /api/witness vs live Nym mixnet calls (cold + 3 warm samples each).
 */
export async function runFullLiveRoutingReport(
  onProgress?: (step: string) => void
): Promise<LiveRoutingReport> {
  const witnessUrl = getWitnessBaseUrl();
  const publicNodeUrl = VERIFIED_BSC_TESTNET_OPERATORS[0].url;

  onProgress?.("Connecting live Nym mixnet tunnel (@nymproject/mix-fetch)...");
  const tunnel = await ensureTunnel();

  onProgress?.("Running server-side Witness RPC IP verification...");
  const witnessProof = await runLiveWitnessProof(witnessUrl);

  onProgress?.("Cross-checking independent echo service (api.ipify.org)...");
  let directIpify: string | null = null;
  let mixnetIpify: string | null = null;
  try {
    const dRes = await clearnetBaselineFetch("https://api.ipify.org", {
      method: "GET",
      purpose: "Direct echo check (api.ipify.org)",
    });
    directIpify = (await dRes.text()).trim();
  } catch {
    directIpify = null;
  }
  try {
    const mRes = await routedFetch("https://api.ipify.org", {
      method: "GET",
      purpose: "Mixnet echo check (api.ipify.org)",
    });
    mixnetIpify = (await mRes.text()).trim();
  } catch {
    mixnetIpify = null;
  }

  onProgress?.("Executing deliberate clearnet bypass drill...");
  const bypassDrill = await runBypassDrill();

  const mcCalldata = encodeFunctionData({
    abi: parseAbi(["function getBlockNumber() view returns (uint256)"]),
    functionName: "getBlockNumber",
  });

  const flowSpecs: Array<{ name: string; method: string; params: unknown[] }> = [
    { name: "eth_blockNumber", method: "eth_blockNumber", params: [] },
    {
      name: "eth_getBalance",
      method: "eth_getBalance",
      params: ["0x000000000000000000000000000000000000dead", "latest"],
    },
    { name: "eth_gasPrice", method: "eth_gasPrice", params: [] },
    {
      name: "eth_call (Multicall3 getBlockNumber)",
      method: "eth_call",
      params: [{ to: MULTICALL3_ADDRESS, data: mcCalldata }, "latest"],
    },
  ];

  const latencyFlows: FlowLatencySummary[] = [];

  for (const spec of flowSpecs) {
    onProgress?.(`Measuring live flow: ${spec.name} (direct baseline vs Nym mixnet)...`);
    const directSamples: number[] = [];
    for (let i = 0; i < 3; i++) {
      try {
        const d = await timedJsonRpc(
          clearnetBaselineFetch,
          witnessUrl,
          spec.method,
          spec.params,
          `Direct baseline (${spec.name})`
        );
        directSamples.push(d.ms);
      } catch {
        // ignore single baseline hiccup
      }
    }

    let coldMs: number | null = null;
    const warmSamples: number[] = [];
    let attempts = 0;

    // First call on PublicNode (captures cold host setup on first flow, warm on subsequent)
    attempts += 1;
    try {
      const first = await timedJsonRpc(
        routedFetch,
        publicNodeUrl,
        spec.method,
        spec.params,
        `Mixnet first call (${spec.name})`
      );
      coldMs = first.ms;
    } catch {
      coldMs = null;
    }

    for (let i = 0; i < 3; i++) {
      attempts += 1;
      try {
        const warm = await timedJsonRpc(
          routedFetch,
          publicNodeUrl,
          spec.method,
          spec.params,
          `Mixnet warm call #${i + 1} (${spec.name})`
        );
        warmSamples.push(warm.ms);
      } catch {
        // counted in attempts
      }
    }

    latencyFlows.push(
      summarizeFlowLatency({
        flow: spec.name,
        directSamplesMs: directSamples,
        mixnetColdMs: coldMs,
        mixnetWarmSamplesMs: warmSamples,
        mixnetAttemptCount: attempts,
      })
    );
  }

  onProgress?.("Live routing report complete.");

  return {
    generatedAt: new Date().toISOString(),
    mode: "live-browser-verification",
    chain: "BNB Smart Chain Testnet (chainId 97)",
    tunnelSetupMs: tunnel.setupMs ?? getTunnelStatus().setupMs,
    witnessProof,
    ipifyEcho: {
      directIp: directIpify,
      mixnetIp: mixnetIpify,
      differs: Boolean(directIpify && mixnetIpify && directIpify !== mixnetIpify),
    },
    bypassDrill,
    latencyFlows,
    flowLedgerSnapshot: getFlowLedger(),
  };
}
