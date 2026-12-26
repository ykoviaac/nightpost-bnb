import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  FailClosedError,
  clearFlowLedger,
  clearnetBaselineFetch,
  getFlowLedger,
  installLeakGuard,
  isProtectedRpcHost,
  routedFetch,
  runBypassDrill,
  uninstallLeakGuard,
} from "../src/lib/nymClient";
import { VERIFIED_BSC_TESTNET_OPERATORS } from "../src/lib/operators";

describe("Fail-closed mixnet enforcement & Leak Guard", () => {
  beforeEach(() => {
    clearFlowLedger();
    uninstallLeakGuard();
  });

  afterEach(() => {
    uninstallLeakGuard();
  });

  it("refuses routedFetch with FailClosedError when Nym tunnel is not connected", async () => {
    await expect(
      routedFetch("https://bsc-testnet-rpc.publicnode.com", {
        method: "POST",
        rpcMethod: "eth_blockNumber",
      })
    ).rejects.toThrow(FailClosedError);

    const ledger = getFlowLedger();
    expect(ledger).toHaveLength(1);
    expect(ledger[0].route).toBe("blocked-bypass");
    expect(ledger[0].status).toBe("blocked");
  });

  it("blocks direct clearnetBaselineFetch to any of the 6 verified BSC Testnet RPCs", async () => {
    for (const op of VERIFIED_BSC_TESTNET_OPERATORS) {
      expect(isProtectedRpcHost(op.url)).toBe(true);
      await expect(clearnetBaselineFetch(op.url)).rejects.toThrow(FailClosedError);
    }
  });

  it("runtime Leak Guard blocks deliberate direct globalThis.fetch to BSC RPCs", async () => {
    installLeakGuard();
    const drill = await runBypassDrill();
    expect(drill.blockedByGuard).toBe(true);
    expect(drill.attemptedUrl).toBe("https://bsc-testnet-rpc.publicnode.com");
    const blocked = getFlowLedger().filter((e) => e.route === "blocked-bypass");
    expect(blocked.length).toBeGreaterThanOrEqual(1);
  });
});
