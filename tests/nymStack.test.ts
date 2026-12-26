import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import {
  buildWitnessReceipt,
  verifyEd25519WitnessReceipt,
  ALLOWED_BSC_TESTNET_RPCS,
  resolveTargetRpc,
} from "../netlify/functions/witness.mjs";
import { verifyWitnessReceipt } from "../src/lib/witnessVerify";
import {
  checkMegaFuelSponsorableOverNym,
  pollOpBnbWalletOverNym,
} from "../src/lib/nymStack";
import { isProtectedRpcHost } from "../src/lib/nymClient";

describe("Signed Witness receipts (Ed25519 & SHA-256) + BNB stack extensions", () => {
  it("signs and verifies Ed25519 Witness receipts both server-side and client-side (WebCrypto)", async () => {
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();

    const nymLookup = {
      isRegisteredNymExit: true,
      nymNode: { nodeId: 2862, identityKey: "3zY2nXFj", hostname: "gw-nl-02", location: "NL", buildVersion: "1.46.0", exitIpr: true, exitNr: true, entry: true },
      directoryStatus: "cached",
      directoryTotalNodes: 891,
      directoryTotalExitIpr: 120,
      directoryFetchedAt: "2026-12-26T20:00:00.000Z",
    };

    const receipt = buildWitnessReceipt({
      observedIp: "152.53.107.48",
      nymLookup,
      rpcTarget: ALLOWED_BSC_TESTNET_RPCS.publicnode,
      rpcMethod: "eth_blockNumber",
      timestamp: "2026-12-26T20:30:00.000Z",
      env: { WITNESS_ED25519_PRIVATE_KEY_PEM: privateKeyPem },
    });

    expect(receipt.signatureType).toBe("ed25519");
    expect(receipt.signingStatus).toBe("ed25519-configured");
    expect(receipt.signature).toBeTruthy();
    expect(receipt.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    expect(receipt.publicKeyRawHex).toHaveLength(64);

    // Server-side Node verification
    expect(verifyEd25519WitnessReceipt(receipt, receipt.publicKeyPem)).toBe(true);

    // Client-side WebCrypto verification
    const clientCheck = await verifyWitnessReceipt(receipt);
    expect(clientCheck.valid).toBe(true);
    expect(clientCheck.mode).toBe("ed25519");

    // Tampering fails verification
    const tampered = { ...receipt, observedIp: "1.2.3.4" };
    expect(verifyEd25519WitnessReceipt(tampered, receipt.publicKeyPem)).toBe(false);
    const tamperedCheck = await verifyWitnessReceipt(tampered);
    expect(tamperedCheck.valid).toBe(false);
  });

  it("allowlists opBNB Testnet and MegaFuel targets in Witness and fail-closed leak guard", () => {
    expect(resolveTargetRpc("opbnb-publicnode")).toBe("https://opbnb-testnet-rpc.publicnode.com");
    expect(resolveTargetRpc("opbnb-bnb")).toBe("https://opbnb-testnet-rpc.bnbchain.org");
    expect(resolveTargetRpc("megafuel-testnet")).toBe("https://bsc-megafuel-testnet.nodereal.io");

    expect(isProtectedRpcHost("https://opbnb-testnet-rpc.publicnode.com")).toBe(true);
    expect(isProtectedRpcHost("https://opbnb-testnet-rpc.bnbchain.org")).toBe(true);
    expect(isProtectedRpcHost("https://bsc-megafuel-testnet.nodereal.io")).toBe(true);
  });

  it("polls opBNB Testnet and checks MegaFuel pm_isSponsorable through injected routedFetch", async () => {
    const mockFetch = async (url: string, opts?: { body?: string }) => {
      const body = JSON.parse(opts?.body || "{}");
      if (url.includes("megafuel")) {
        expect(body.method).toBe("pm_isSponsorable");
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: { sponsorable: true } }), { status: 200 });
      }
      if (body.method === "eth_chainId") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x15eb" }), { status: 200 });
      }
      if (body.method === "eth_blockNumber") {
        return new Response(JSON.stringify({ jsonrpc: "2.0", id: 2, result: "0x100" }), { status: 200 });
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 3, result: "0xde0b6b3a7640000" }), { status: 200 });
    };

    const opbnb = await pollOpBnbWalletOverNym(
      "0x000000000000000000000000000000000000dEaD",
      0,
      mockFetch as never
    );
    expect(opbnb.chainIdHex).toBe("0x15eb");
    expect(opbnb.blockNumber).toBe(256n);
    expect(opbnb.nativeBalanceFormatted).toBe("1");

    const mf = await checkMegaFuelSponsorableOverNym(
      { from: "0x0000000000000000000000000000000000000001", to: "0x000000000000000000000000000000000000dEaD" },
      mockFetch as never
    );
    expect(mf.sponsorable).toBe(true);
  });
});
