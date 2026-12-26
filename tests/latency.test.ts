import { describe, it, expect } from "vitest";
import { VERIFIED_REFERENCE_SNAPSHOT, median, percentile, summarizeFlowLatency } from "../src/lib/latency";

describe("Latency separation & summary statistics", () => {
  it("computes median and p95 accurately", () => {
    expect(median([10, 50, 30, 40, 20])).toBe(30);
    expect(percentile([400, 500, 600, 700, 1000], 95)).toBe(940);
    expect(median([])).toBeNull();
  });

  it("keeps cold first-host call strictly separated from warm p50/p95", () => {
    const summary = summarizeFlowLatency({
      flow: "eth_blockNumber",
      directSamplesMs: [18, 22, 19],
      mixnetColdMs: 9212,
      mixnetWarmSamplesMs: [450, 510, 620, 700],
      mixnetAttemptCount: 5,
    });
    expect(summary.directMedianMs).toBe(19);
    expect(summary.mixnetColdMs).toBe(9212);
    expect(summary.mixnetWarmP50Ms).toBe(565);
    expect(summary.mixnetWarmMinMs).toBe(450);
    expect(summary.mixnetWarmMaxMs).toBe(700);
    expect(summary.mixnetSuccessCount).toBe(5);
  });

  it("includes the Dec 24, 2026 verified reference snapshot with 6 flows", () => {
    expect(VERIFIED_REFERENCE_SNAPSHOT.flows).toHaveLength(6);
    expect(VERIFIED_REFERENCE_SNAPSHOT.exitVerifiedInNymDirectory).toBe(true);
  });
});
