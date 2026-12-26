import { describe, it, expect } from "vitest";
import { encodeFunctionResult, parseAbi } from "viem";
import {
  buildMulticall3PollCalldata,
  decodeMulticall3PollResult,
  nextJitteredIntervalMs,
  padAddressTopic,
  pollWatchedWallet,
} from "../src/lib/watcher";
import { VERIFIED_BSC_TESTNET_OPERATORS } from "../src/lib/operators";

const MC_ABI = parseAbi([
  "function getBlockNumber() view returns (uint256 blockNumber)",
  "function getEthBalance(address addr) view returns (uint256 balance)",
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
]);

describe("Multicall3 private watcher", () => {
  it("pads EVM addresses to 32-byte Transfer log topic", () => {
    const topic = padAddressTopic("0x000000000000000000000000000000000000dEaD");
    expect(topic).toBe("0x000000000000000000000000000000000000000000000000000000000000dead");
  });

  it("builds and decodes Multicall3 aggregate3 poll payloads", () => {
    const calldata = buildMulticall3PollCalldata("0x000000000000000000000000000000000000dEaD");
    expect(calldata.startsWith("0x82ad56cb")).toBe(true); // aggregate3 selector

    const blockBytes = encodeFunctionResult({ abi: MC_ABI, functionName: "getBlockNumber", result: 48123456n });
    const balBytes = encodeFunctionResult({
      abi: MC_ABI,
      functionName: "getEthBalance",
      result: 1500000000000000000n,
    });
    const aggBytes = encodeFunctionResult({
      abi: MC_ABI,
      functionName: "aggregate3",
      result: [
        { success: true, returnData: blockBytes },
        { success: true, returnData: balBytes },
      ],
    });

    const decoded = decodeMulticall3PollResult(aggBytes);
    expect(decoded.blockNumber).toBe(48123456n);
    expect(decoded.nativeBalanceWei).toBe(1500000000000000000n);
    expect(decoded.tokenBalanceRaw).toBeNull();
  });

  it("computes jittered polling intervals within 15s +/- 30%", () => {
    expect(nextJitteredIntervalMs(15000, 0.3, () => 0)).toBe(10500);
    expect(nextJitteredIntervalMs(15000, 0.3, () => 0.5)).toBe(15000);
    expect(nextJitteredIntervalMs(15000, 0.3, () => 1)).toBe(19500);
  });

  it("polls wallet exclusively through the injected routedFetch against its pinned operator", async () => {
    const calledUrls: string[] = [];
    const blockBytes = encodeFunctionResult({ abi: MC_ABI, functionName: "getBlockNumber", result: 990001n });
    const balBytes = encodeFunctionResult({ abi: MC_ABI, functionName: "getEthBalance", result: 250000000000000000n });
    const aggBytes = encodeFunctionResult({
      abi: MC_ABI,
      functionName: "aggregate3",
      result: [
        { success: true, returnData: blockBytes },
        { success: true, returnData: balBytes },
      ],
    });

    const mockRoutedFetch = async (url: string) => {
      calledUrls.push(url);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: aggBytes }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const op = VERIFIED_BSC_TESTNET_OPERATORS[1]; // dRPC
    const snap = await pollWatchedWallet(
      { id: "w1", label: "Desk 1", address: "0x000000000000000000000000000000000000dEaD" },
      op,
      mockRoutedFetch as typeof import("../src/lib/nymClient").routedFetch
    );

    expect(calledUrls).toEqual([op.url]);
    expect(snap.operatorId).toBe("drpc");
    expect(snap.nativeBalanceFormatted).toBe("0.25");
    expect(snap.usedMulticall3).toBe(true);
  });
});
