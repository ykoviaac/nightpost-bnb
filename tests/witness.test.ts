import { describe, it, expect } from "vitest";
import {
  ALLOWED_BSC_TESTNET_RPCS,
  buildWitnessReceipt,
  extractClientIp,
  indexNymDirectory,
  lookupNymExit,
  resolveTargetRpc,
} from "../netlify/functions/witness.mjs";

const SAMPLE_NYM_DIRECTORY = {
  data: [
    {
      node_id: 2862,
      description: {
        host_information: {
          ip_address: ["152.53.107.48"],
          hostname: "gw-nl-02.nym.aethergate.org",
          keys: { ed25519: "3zY2nXFjL8whdwjxnLHFtaxQudpoAhoJU2DR3bcZcT79" },
        },
        declared_role: { mixnode: false, entry: true, exit_nr: true, exit_ipr: true },
        auxiliary_details: { location: "NL" },
        build_information: { build_version: "1.46.0" },
      },
    },
    {
      node_id: 2543,
      description: {
        host_information: {
          ip_address: ["95.217.155.177"],
          hostname: null,
          keys: { ed25519: "HPoWGyhZdR2V5xWe5BN6CNrxbn7Bzn1honEQ9pNVNpRX" },
        },
        declared_role: { mixnode: true, entry: false, exit_nr: false, exit_ipr: false },
        auxiliary_details: { location: "DE" },
        build_information: { build_version: "1.46.0" },
      },
    },
  ],
};

describe("Witness RPC Netlify Function helpers", () => {
  it("extracts client IP prioritizing x-nf-client-connection-ip over x-forwarded-for", () => {
    expect(
      extractClientIp({
        "X-Nf-Client-Connection-Ip": "185.246.188.207",
        "x-forwarded-for": "10.0.0.1, 10.0.0.2",
      })
    ).toBe("185.246.188.207");

    expect(extractClientIp({ "x-forwarded-for": "138.226.252.52, 172.16.0.1" })).toBe("138.226.252.52");
  });

  it("indexes Nym directory and distinguishes exit_ipr: true from mixnode-only and non-Nym IPs", async () => {
    const indexed = indexNymDirectory(SAMPLE_NYM_DIRECTORY);
    expect(indexed.totalNodes).toBe(2);
    expect(indexed.totalExitIpr).toBe(1);

    const mockFetch = async () =>
      new Response(JSON.stringify(SAMPLE_NYM_DIRECTORY), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    const exitHit = await lookupNymExit("152.53.107.48", mockFetch as typeof fetch);
    expect(exitHit.isRegisteredNymExit).toBe(true);
    expect(exitHit.nymNode?.hostname).toBe("gw-nl-02.nym.aethergate.org");

    const mixnodeHit = await lookupNymExit("95.217.155.177", mockFetch as typeof fetch);
    expect(mixnodeHit.isRegisteredNymExit).toBe(false);

    const clearnetHit = await lookupNymExit("104.28.196.252", mockFetch as typeof fetch);
    expect(clearnetHit.isRegisteredNymExit).toBe(false);
    expect(clearnetHit.nymNode).toBeNull();
  });

  it("builds deterministic SHA-256 witness receipts and strictly allowlists BSC Testnet RPC targets", () => {
    const nymLookup = {
      isRegisteredNymExit: true,
      nymNode: { nodeId: 2862, identityKey: "3zY2nXFj", hostname: "gw-nl-02", location: "NL", buildVersion: "1.46.0", exitIpr: true, exitNr: true, entry: true },
      directoryStatus: "cached",
      directoryTotalNodes: 891,
      directoryTotalExitIpr: 120,
      directoryFetchedAt: "2026-12-24T21:00:00.000Z",
    };

    const r1 = buildWitnessReceipt({
      observedIp: "152.53.107.48",
      nymLookup,
      rpcTarget: ALLOWED_BSC_TESTNET_RPCS.publicnode,
      rpcMethod: "eth_blockNumber",
      timestamp: "2026-12-24T21:30:00.000Z",
    });
    const r2 = buildWitnessReceipt({
      observedIp: "152.53.107.48",
      nymLookup,
      rpcTarget: ALLOWED_BSC_TESTNET_RPCS.publicnode,
      rpcMethod: "eth_blockNumber",
      timestamp: "2026-12-24T21:30:00.000Z",
    });
    expect(r1.receiptHash).toHaveLength(64);
    expect(r1.receiptHash).toBe(r2.receiptHash);

    expect(resolveTargetRpc("drpc")).toBe(ALLOWED_BSC_TESTNET_RPCS.drpc);
    expect(resolveTargetRpc("https://evil.example.com")).toBe(ALLOWED_BSC_TESTNET_RPCS.publicnode);
  });

  it("handles OPTIONS preflight and rejects malformed POST JSON cleanly", async () => {
    const { handler } = await import("../netlify/functions/witness.mjs");
    const optRes = await handler({ httpMethod: "OPTIONS", headers: {} });
    expect(optRes.statusCode).toBe(204);
    expect(optRes.headers["Access-Control-Allow-Origin"]).toBe("*");

    const badPost = await handler({
      httpMethod: "POST",
      headers: { "x-nf-client-connection-ip": "152.53.107.48" },
      body: "not-json",
    });
    expect(badPost.statusCode).toBe(400);

    const missingMethod = await handler({
      httpMethod: "POST",
      headers: { "x-nf-client-connection-ip": "152.53.107.48" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1 }),
    });
    expect(missingMethod.statusCode).toBe(400);
  });
});
