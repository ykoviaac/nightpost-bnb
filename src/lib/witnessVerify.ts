export interface VerifiableWitnessReceipt {
  observedIp: string;
  ipFamily: string;
  isRegisteredNymExit: boolean;
  nymNode?: {
    nodeId?: number | null;
    identityKey?: string | null;
  } | null;
  rpcTarget?: string | null;
  rpcMethod?: string | null;
  rpcResultDigest?: string | null;
  timestamp: string;
  receiptHash: string;
  signatureType: "ed25519" | "hmac-sha256" | "sha256-witness-digest" | string;
  signingStatus?: string;
  signature?: string | null;
  publicKeyPem?: string | null;
  publicKeyRawHex?: string | null;
}

export interface WitnessVerificationResult {
  valid: boolean;
  mode: "ed25519" | "sha256-digest" | "hmac-unverifiable-client" | "invalid";
  reason: string;
}

export function canonicalizeWitnessReceipt(receipt: VerifiableWitnessReceipt): string {
  return JSON.stringify({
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
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function pemToDerBytes(pem: string): Uint8Array {
  const b64 = pem
    .replace(/-----BEGIN [A-Z0-9 ]+-----/g, "")
    .replace(/-----END [A-Z0-9 ]+-----/g, "")
    .replace(/s+/g, "");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Verifies a Witness receipt in the browser or Node using WebCrypto (crypto.subtle).
 * - For Ed25519 receipts, verifies both the canonical SHA-256 receiptHash and the Ed25519 signature against the published public key.
 * - For SHA-256 digest receipts (when no server signing key is configured), verifies canonical payload integrity.
 * - For HMAC-SHA256 receipts, reports that server-secret verification is required off-client.
 */
export async function verifyWitnessReceipt(
  receipt: VerifiableWitnessReceipt,
  overridePublicKeyPem?: string
): Promise<WitnessVerificationResult> {
  const canonical = canonicalizeWitnessReceipt(receipt);
  const encoded = new TextEncoder().encode(canonical);

  if (receipt.signatureType === "hmac-sha256") {
    return {
      valid: false,
      mode: "hmac-unverifiable-client",
      reason: "HMAC-SHA256 receipts require the server shared secret to verify; configure Ed25519 for public verifiability.",
    };
  }

  const digestBuf = await crypto.subtle.digest("SHA-256", encoded);
  const computedHash = bytesToHex(new Uint8Array(digestBuf));
  if (computedHash !== receipt.receiptHash) {
    return {
      valid: false,
      mode: "invalid",
      reason: "Canonical receiptHash mismatch — payload was altered.",
    };
  }

  if (receipt.signatureType === "ed25519") {
    const pem = overridePublicKeyPem || receipt.publicKeyPem;
    if (!pem || !receipt.signature) {
      return {
        valid: false,
        mode: "invalid",
        reason: "Ed25519 receipt is missing publicKeyPem or signature.",
      };
    }

    try {
      const spki = pemToDerBytes(pem);
      const key = await crypto.subtle.importKey(
        "spki",
        spki.buffer as ArrayBuffer,
        { name: "Ed25519" },
        false,
        ["verify"]
      );
      const sigBytes = base64ToBytes(receipt.signature);
      const ok = await crypto.subtle.verify(
        { name: "Ed25519" },
        key,
        sigBytes.buffer as ArrayBuffer,
        encoded
      );
      return ok
        ? {
            valid: true,
            mode: "ed25519",
            reason: "Ed25519 signature and canonical SHA-256 digest verified against Witness public key.",
          }
        : {
            valid: false,
            mode: "invalid",
            reason: "Ed25519 signature verification failed.",
          };
    } catch (err) {
      return {
        valid: false,
        mode: "invalid",
        reason: `Ed25519 verification error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  return {
    valid: true,
    mode: "sha256-digest",
    reason: "Canonical SHA-256 witness digest verified (server Ed25519 signing key not configured).",
  };
}
