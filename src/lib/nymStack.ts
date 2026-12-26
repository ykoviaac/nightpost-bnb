import { formatEther } from "viem";
import { ensureTunnel, recordFlowEntry, routedFetch } from "./nymClient";
import {
  BSC_TESTNET_WSS_ENDPOINT,
  MEGAFUEL_TESTNET_ENDPOINT,
  OPBNB_TESTNET_CHAIN_ID_HEX,
  VERIFIED_OPBNB_TESTNET_OPERATORS,
} from "./operators";

export interface OpBnbWatchResult {
  address: string;
  operatorName: string;
  operatorUrl: string;
  chainIdHex: string;
  blockNumber: bigint;
  nativeBalanceWei: bigint;
  nativeBalanceFormatted: string;
  latencyMs: number;
  polledAt: string;
}

export interface MegaFuelCheckResult {
  endpoint: string;
  from: string;
  to: string;
  sponsorable: boolean;
  rawResult: unknown;
  latencyMs: number;
  checkedAt: string;
}

export interface MixDnsResolutionResult {
  hostname: string;
  resolvedIp: string;
  latencyMs: number;
  resolvedAt: string;
}

export interface MixWebSocketProbeResult {
  url: string;
  method: string;
  blockNumberHex: string;
  blockNumber: number;
  latencyMs: number;
  probedAt: string;
}

/**
 * Watches a receiving address on opBNB Testnet (chainId 5611 / 0x15eb)
 * exclusively through the Nym mixnet.
 */
export async function pollOpBnbWalletOverNym(
  address: string,
  operatorIndex = 0,
  fetchFn: typeof routedFetch = routedFetch
): Promise<OpBnbWatchResult> {
  const op = VERIFIED_OPBNB_TESTNET_OPERATORS[operatorIndex] ?? VERIFIED_OPBNB_TESTNET_OPERATORS[0];
  const t0 = performance.now();

  const [chainRes, blockRes, balRes] = await Promise.all([
    fetchFn(op.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
      rpcMethod: "opbnb:eth_chainId",
      purpose: `Verify opBNB Testnet chainId via ${op.name}`,
    }),
    fetchFn(op.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "eth_blockNumber", params: [] }),
      rpcMethod: "opbnb:eth_blockNumber",
      purpose: `Fetch opBNB Testnet head via ${op.name}`,
    }),
    fetchFn(op.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "eth_getBalance", params: [address, "latest"] }),
      rpcMethod: "opbnb:eth_getBalance",
      purpose: `Watch opBNB Testnet balance for ${address.slice(0, 10)}... via ${op.name}`,
    }),
  ]);

  const chainJson = (await chainRes.json()) as { result?: string };
  const blockJson = (await blockRes.json()) as { result?: string };
  const balJson = (await balRes.json()) as { result?: string };

  if (chainJson.result?.toLowerCase() !== OPBNB_TESTNET_CHAIN_ID_HEX) {
    throw new Error(`Expected opBNB Testnet (${OPBNB_TESTNET_CHAIN_ID_HEX}), got ${chainJson.result}`);
  }

  const blockNumber = BigInt(blockJson.result || "0x0");
  const nativeBalanceWei = BigInt(balJson.result || "0x0");

  return {
    address,
    operatorName: op.name,
    operatorUrl: op.url,
    chainIdHex: chainJson.result,
    blockNumber,
    nativeBalanceWei,
    nativeBalanceFormatted: formatEther(nativeBalanceWei),
    latencyMs: Math.round(performance.now() - t0),
    polledAt: new Date().toISOString(),
  };
}

/**
 * Queries BNB Chain MegaFuel Paymaster (pm_isSponsorable) through the Nym mixnet
 * to check gas-sponsorship eligibility without leaking payer/payee metadata to NodeReal.
 */
export async function checkMegaFuelSponsorableOverNym(
  input: { from: string; to: string; valueHex?: string; dataHex?: string },
  fetchFn: typeof routedFetch = routedFetch
): Promise<MegaFuelCheckResult> {
  const t0 = performance.now();
  const payload = {
    jsonrpc: "2.0",
    id: 1,
    method: "pm_isSponsorable",
    params: [
      {
        from: input.from,
        to: input.to,
        value: input.valueHex ?? "0x0",
        data: input.dataHex ?? "0x",
      },
    ],
  };

  const res = await fetchFn(MEGAFUEL_TESTNET_ENDPOINT.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    rpcMethod: "pm_isSponsorable",
    purpose: "Check BNB MegaFuel gas-sponsorship eligibility over Nym",
  });

  const json = (await res.json()) as { result?: { sponsorable?: boolean }; error?: { message?: string } };
  if (json.error) {
    throw new Error(json.error.message || "MegaFuel pm_isSponsorable error");
  }

  return {
    endpoint: MEGAFUEL_TESTNET_ENDPOINT.url,
    from: input.from,
    to: input.to,
    sponsorable: Boolean(json.result?.sponsorable),
    rawResult: json.result ?? null,
    latencyMs: Math.round(performance.now() - t0),
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Resolves an RPC hostname through the Nym mixnet using @nymproject/mix-dns
 * so DNS queries do not leak to the user's local ISP resolver.
 */
export async function resolveHostOverMixDns(hostname: string): Promise<MixDnsResolutionResult> {
  await ensureTunnel();
  const t0 = performance.now();
  const { mixDNS } = await import("@nymproject/mix-dns");
  const resolvedIp = await mixDNS(hostname);
  const latencyMs = Math.round(performance.now() - t0);

  recordFlowEntry({
    route: "mixnet",
    host: hostname,
    method: "DNS/DoH",
    purpose: `Mix-DNS resolve ${hostname} -> ${resolvedIp}`,
    durationMs: latencyMs,
    status: 200,
    note: "Resolved through @nymproject/mix-dns over Nym mixnet.",
  });

  return {
    hostname,
    resolvedIp,
    latencyMs,
    resolvedAt: new Date().toISOString(),
  };
}

/**
 * Opens a live WebSocket JSON-RPC session over the Nym mixnet using @nymproject/mix-websocket
 * and fetches the latest BSC Testnet block number.
 */
export async function probeRpcWebSocketOverNym(
  wsUrl = BSC_TESTNET_WSS_ENDPOINT.url,
  timeoutMs = 15000
): Promise<MixWebSocketProbeResult> {
  await ensureTunnel();
  const t0 = performance.now();
  const { MixWebSocket } = await import("@nymproject/mix-websocket");

  const blockNumberHex = await new Promise<string>((resolve, reject) => {
    const ws = new MixWebSocket(wsUrl);
    const timer = setTimeout(() => {
      void ws.close().catch(() => {});
      reject(new Error(`MixWebSocket probe timed out after ${timeoutMs} ms`));
    }, timeoutMs);

    ws.addEventListener("message", (evt: Event) => {
      try {
        const msgEvt = evt as MessageEvent;
        const text =
          typeof msgEvt.data === "string"
            ? msgEvt.data
            : new TextDecoder().decode(new Uint8Array(msgEvt.data));
        const parsed = JSON.parse(text) as { id?: number; result?: string; error?: { message?: string } };
        if (parsed.id === 97) {
          clearTimeout(timer);
          void ws.close().catch(() => {});
          if (parsed.result) resolve(parsed.result);
          else reject(new Error(parsed.error?.message || "Missing WS result"));
        }
      } catch (err) {
        clearTimeout(timer);
        void ws.close().catch(() => {});
        reject(err);
      }
    });

    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("MixWebSocket transport error"));
    });

    ws.opened()
      .then(() =>
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: 97, method: "eth_blockNumber", params: [] }))
      )
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });

  const latencyMs = Math.round(performance.now() - t0);
  recordFlowEntry({
    route: "mixnet",
    host: new URL(wsUrl).host,
    method: "WSS:eth_blockNumber",
    purpose: `Mix-WebSocket live RPC probe (${blockNumberHex})`,
    durationMs: latencyMs,
    status: 200,
    note: "Sent over @nymproject/mix-websocket through Nym mixnet.",
  });

  return {
    url: wsUrl,
    method: "eth_blockNumber",
    blockNumberHex,
    blockNumber: parseInt(blockNumberHex, 16),
    latencyMs,
    probedAt: new Date().toISOString(),
  };
}
