import crypto from "node:crypto";

const NYM_DIRECTORY_URL = "https://validator.nymtech.net/api/v1/nym-nodes/described";
const DIRECTORY_TTL_MS = 10 * 60 * 1000;

export const ALLOWED_BSC_TESTNET_RPCS = {
  publicnode: "https://bsc-testnet-rpc.publicnode.com",
  drpc: "https://bsc-testnet.drpc.org",
  thirdweb: "https://97.rpc.thirdweb.com",
  "bnb-s1": "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
  "bnb-prebsc": "https://bsc-prebsc-dataseed.bnbchain.org",
  "bnb-testnet": "https://bsc-testnet-dataseed.bnbchain.org",
};

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
};

let directoryCache = {
  fetchedAt: 0,
  totalNodes: 0,
  totalExitIpr: 0,
  byIp: new Map(),
};

export function extractClientIp(headers = {}) {
  const normalized = {};
  for (const [k, v] of Object.entries(headers)) {
    normalized[k.toLowerCase()] = v;
  }
  const nfIp = normalized["x-nf-client-connection-ip"];
  if (typeof nfIp === "string" && nfIp.trim()) {
    return nfIp.trim();
  }
  const xff = normalized["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  const clientIp = normalized["client-ip"];
  if (typeof clientIp === "string" && clientIp.trim()) {
    return clientIp.trim();
  }
  return "unknown";
}

export function indexNymDirectory(payload) {
  const byIp = new Map();
  const nodes = Array.isArray(payload?.data) ? payload.data : [];
  let totalExitIpr = 0;

  for (const node of nodes) {
    const desc = node?.description;
    if (!desc) continue;
    const role = desc.declared_role || {};
    const exitIpr = Boolean(role.exit_ipr);
    if (exitIpr) totalExitIpr += 1;

    const ips = desc.host_information?.ip_address;
    if (!Array.isArray(ips)) continue;

    const entry = {
      nodeId: node.node_id ?? null,
      identityKey: desc.host_information?.keys?.ed25519 ?? null,
      hostname: desc.host_information?.hostname ?? null,
      location: desc.auxiliary_details?.location ?? null,
      buildVersion: desc.build_information?.build_version ?? null,
      exitIpr,
      exitNr: Boolean(role.exit_nr),
      entry: Boolean(role.entry),
    };

    for (const rawIp of ips) {
      if (typeof rawIp === "string" && rawIp.trim()) {
        byIp.set(rawIp.trim(), entry);
      }
    }
  }

  return {
    totalNodes: nodes.length,
    totalExitIpr,
    byIp,
  };
}

export async function lookupNymExit(ip, fetchImpl = fetch) {
  const now = Date.now();
  let directoryStatus = "cached";

  if (!directoryCache.fetchedAt || now - directoryCache.fetchedAt > DIRECTORY_TTL_MS || directoryCache.byIp.size === 0) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetchImpl(NYM_DIRECTORY_URL, {
        headers: { accept: "application/json" },
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        throw new Error(`Directory HTTP ${res.status}`);
      }
      const json = await res.json();
      const indexed = indexNymDirectory(json);
      directoryCache = {
        fetchedAt: now,
        totalNodes: indexed.totalNodes,
        totalExitIpr: indexed.totalExitIpr,
        byIp: indexed.byIp,
      };
      directoryStatus = "live-fetched";
    } catch (err) {
      directoryStatus = `unavailable: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  const matched = ip && ip !== "unknown" ? directoryCache.byIp.get(ip) ?? null : null;
  return {
    isRegisteredNymExit: Boolean(matched?.exitIpr),
    nymNode: matched,
    directoryStatus,
    directoryTotalNodes: directoryCache.totalNodes,
    directoryTotalExitIpr: directoryCache.totalExitIpr,
    directoryFetchedAt: directoryCache.fetchedAt ? new Date(directoryCache.fetchedAt).toISOString() : null,
  };
}

/**
 * @param {{
 *   observedIp: string;
 *   nymLookup: any;
 *   rpcTarget?: string | null;
 *   rpcMethod?: string | null;
 *   rpcResultDigest?: string | null;
 *   upstreamLatencyMs?: number | null;
 *   timestamp?: string;
 * }} input
 */
export function buildWitnessReceipt({
  observedIp,
  nymLookup,
  rpcTarget = null,
  rpcMethod = null,
  rpcResultDigest = null,
  upstreamLatencyMs = null,
  timestamp = new Date().toISOString(),
}) {
  const ipFamily = observedIp.includes(":") ? "IPv6" : observedIp === "unknown" ? "unknown" : "IPv4";
  const payload = {
    observedIp,
    ipFamily,
    isRegisteredNymExit: nymLookup.isRegisteredNymExit,
    nymNodeId: nymLookup.nymNode?.nodeId ?? null,
    nymNodeIdentity: nymLookup.nymNode?.identityKey ?? null,
    rpcTarget,
    rpcMethod,
    rpcResultDigest,
    timestamp,
  };

  const secret = process.env.WITNESS_SIGNING_SECRET;
  const canonical = JSON.stringify(payload);
  const receiptHash = secret
    ? crypto.createHmac("sha256", secret).update(canonical).digest("hex")
    : crypto.createHash("sha256").update(canonical).digest("hex");

  return {
    observedIp,
    ipFamily,
    isRegisteredNymExit: nymLookup.isRegisteredNymExit,
    nymNode: nymLookup.nymNode,
    directoryStatus: nymLookup.directoryStatus,
    directoryTotalNodes: nymLookup.directoryTotalNodes,
    directoryTotalExitIpr: nymLookup.directoryTotalExitIpr,
    directoryFetchedAt: nymLookup.directoryFetchedAt,
    rpcTarget,
    rpcMethod,
    upstreamLatencyMs,
    timestamp,
    receiptHash,
    signatureType: secret ? "hmac-sha256" : "sha256-witness-digest",
  };
}

export function resolveTargetRpc(targetKey) {
  if (targetKey && Object.prototype.hasOwnProperty.call(ALLOWED_BSC_TESTNET_RPCS, targetKey)) {
    return ALLOWED_BSC_TESTNET_RPCS[targetKey];
  }
  return ALLOWED_BSC_TESTNET_RPCS.publicnode;
}

export const handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }

  const observedIp = extractClientIp(event.headers || {});
  const query = event.queryStringParameters || {};
  const nymLookup = await lookupNymExit(observedIp);

  if (event.httpMethod === "GET") {
    const witness = buildWitnessReceipt({
      observedIp,
      nymLookup,
      rpcMethod: "witness_echo",
    });
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        service: "nightpost-witness-rpc",
        mode: query.mode || "echo",
        chain: "BNB Smart Chain Testnet (chainId 97)",
        witness,
      }),
    };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: "Method not allowed. Use GET (echo) or POST (JSON-RPC 2.0)." }),
    };
  }

  let rpcBody;
  try {
    rpcBody = JSON.parse(event.body || "{}");
  } catch {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: "Invalid JSON-RPC request body" }),
    };
  }

  const isBatch = Array.isArray(rpcBody);
  const rpcMethod = isBatch
    ? rpcBody.map((item) => item?.method || "unknown").join(",")
    : typeof rpcBody?.method === "string"
      ? rpcBody.method
      : null;

  if (!rpcMethod) {
    return {
      statusCode: 400,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: "Missing JSON-RPC method" }),
    };
  }

  const rpcTarget = resolveTargetRpc(query.target);
  const t0 = Date.now();
  let upstreamJson;
  let upstreamStatus = 200;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    const upstreamRes = await fetch(rpcTarget, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(rpcBody),
      signal: controller.signal,
    });
    clearTimeout(timer);
    upstreamStatus = upstreamRes.status;
    upstreamJson = await upstreamRes.json();
  } catch (err) {
    return {
      statusCode: 502,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        error: `Upstream BSC Testnet RPC error: ${err instanceof Error ? err.message : String(err)}`,
        witness: buildWitnessReceipt({
          observedIp,
          nymLookup,
          rpcTarget,
          rpcMethod,
          upstreamLatencyMs: Date.now() - t0,
        }),
      }),
    };
  }

  const upstreamLatencyMs = Date.now() - t0;
  const rpcResultDigest = crypto
    .createHash("sha256")
    .update(JSON.stringify(upstreamJson))
    .digest("hex")
    .slice(0, 16);

  const witness = buildWitnessReceipt({
    observedIp,
    nymLookup,
    rpcTarget,
    rpcMethod,
    rpcResultDigest,
    upstreamLatencyMs,
  });

  if (isBatch) {
    return {
      statusCode: upstreamStatus,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        batch: upstreamJson,
        witness,
      }),
    };
  }

  return {
    statusCode: upstreamStatus,
    headers: CORS_HEADERS,
    body: JSON.stringify({
      ...upstreamJson,
      witness,
    }),
  };
};
