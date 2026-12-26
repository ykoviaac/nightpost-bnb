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
  "opbnb-publicnode": "https://opbnb-testnet-rpc.publicnode.com",
  "opbnb-bnb": "https://opbnb-testnet-rpc.bnbchain.org",
  "megafuel-testnet": "https://bsc-megafuel-testnet.nodereal.io",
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

export function loadEd25519Keypair(env = process.env) {
  const pemRaw = env?.WITNESS_ED25519_PRIVATE_KEY_PEM;
  const derB64 = env?.WITNESS_ED25519_PRIVATE_KEY_DER_B64;
  if (!pemRaw && !derB64) return null;

  try {
    const privateKey = pemRaw
      ? crypto.createPrivateKey({
          key: pemRaw.replace(/\\n/g, "\n"),
          format: "pem",
        })
      : crypto.createPrivateKey({
          key: Buffer.from(derB64, "base64"),
          format: "der",
          type: "pkcs8",
        });

    if (privateKey.asymmetricKeyType !== "ed25519") {
      return null;
    }

    const publicKey = crypto.createPublicKey(privateKey);
    const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const spkiDer = publicKey.export({ type: "spki", format: "der" });
    // Last 32 bytes of Ed25519 SPKI DER are the raw 32-byte public key
    const publicKeyRawHex = Buffer.from(spkiDer).subarray(-32).toString("hex");
    return { privateKey, publicKey, publicKeyPem, publicKeyRawHex };
  } catch {
    return null;
  }
}

export function canonicalWitnessPayload({
  observedIp,
  ipFamily,
  isRegisteredNymExit,
  nymNodeId,
  nymNodeIdentity,
  rpcTarget = null,
  rpcMethod = null,
  rpcResultDigest = null,
  timestamp,
}) {
  return JSON.stringify({
    observedIp,
    ipFamily,
    isRegisteredNymExit,
    nymNodeId,
    nymNodeIdentity,
    rpcTarget,
    rpcMethod,
    rpcResultDigest,
    timestamp,
  });
}

export function verifyEd25519WitnessReceipt(receipt, publicKeyPem) {
  if (!receipt || !receipt.signature || !publicKeyPem) return false;
  const canonical = canonicalWitnessPayload({
    observedIp: receipt.observedIp,
    ipFamily: receipt.ipFamily,
    isRegisteredNymExit: receipt.isRegisteredNymExit,
    nymNodeId: receipt.nymNode?.nodeId ?? null,
    nymNodeIdentity: receipt.nymNode?.identityKey ?? null,
    rpcTarget: receipt.rpcTarget ?? null,
    rpcMethod: receipt.rpcMethod ?? null,
    rpcResultDigest: receipt.rpcResultDigest ?? null,
    timestamp: receipt.timestamp,
  });
  try {
    const pub = crypto.createPublicKey(publicKeyPem);
    return crypto.verify(
      null,
      Buffer.from(canonical, "utf8"),
      pub,
      Buffer.from(receipt.signature, "base64")
    );
  } catch {
    return false;
  }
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
 *   env?: Record<string, string | undefined>;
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
  env = process.env,
}) {
  const ipFamily = observedIp.includes(":") ? "IPv6" : observedIp === "unknown" ? "unknown" : "IPv4";
  const canonical = canonicalWitnessPayload({
    observedIp,
    ipFamily,
    isRegisteredNymExit: nymLookup.isRegisteredNymExit,
    nymNodeId: nymLookup.nymNode?.nodeId ?? null,
    nymNodeIdentity: nymLookup.nymNode?.identityKey ?? null,
    rpcTarget,
    rpcMethod,
    rpcResultDigest,
    timestamp,
  });

  const edKey = loadEd25519Keypair(env);
  const hmacSecret = env?.WITNESS_SIGNING_SECRET;

  let signatureType = "sha256-witness-digest";
  let signingStatus = "digest-only-unconfigured";
  let signature = null;
  let publicKeyPem = null;
  let publicKeyRawHex = null;
  let receiptHash = crypto.createHash("sha256").update(canonical).digest("hex");

  if (edKey) {
    signatureType = "ed25519";
    signingStatus = "ed25519-configured";
    signature = crypto.sign(null, Buffer.from(canonical, "utf8"), edKey.privateKey).toString("base64");
    publicKeyPem = edKey.publicKeyPem;
    publicKeyRawHex = edKey.publicKeyRawHex;
  } else if (hmacSecret) {
    signatureType = "hmac-sha256";
    signingStatus = "hmac-configured";
    receiptHash = crypto.createHmac("sha256", hmacSecret).update(canonical).digest("hex");
  }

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
    rpcResultDigest,
    upstreamLatencyMs,
    timestamp,
    receiptHash,
    signatureType,
    signingStatus,
    signature,
    publicKeyPem,
    publicKeyRawHex,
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

  const query = event.queryStringParameters || {};

  if (event.httpMethod === "GET" && query.mode === "pubkey") {
    const edKey = loadEd25519Keypair(process.env);
    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        service: "nightpost-witness-rpc",
        mode: "pubkey",
        signingStatus: edKey
          ? "ed25519-configured"
          : process.env.WITNESS_SIGNING_SECRET
            ? "hmac-configured"
            : "digest-only-unconfigured",
        algorithm: edKey ? "Ed25519" : process.env.WITNESS_SIGNING_SECRET ? "HMAC-SHA256" : "SHA-256",
        publicKeyPem: edKey?.publicKeyPem ?? null,
        publicKeyRawHex: edKey?.publicKeyRawHex ?? null,
      }),
    };
  }

  const observedIp = extractClientIp(event.headers || {});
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
        chain: "BNB Smart Chain Testnet (chainId 97) + opBNB Testnet (chainId 5611)",
        witness,
      }),
    };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: "Method not allowed. Use GET (echo/pubkey) or POST (JSON-RPC 2.0)." }),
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
        error: `Upstream BNB/opBNB RPC error: ${err instanceof Error ? err.message : String(err)}`,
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
