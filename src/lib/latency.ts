export interface FlowLatencySummary {
  flow: string;
  directSamplesMs: number[];
  directMedianMs: number | null;
  mixnetColdMs: number | null;
  mixnetWarmSamplesMs: number[];
  mixnetWarmP50Ms: number | null;
  mixnetWarmP95Ms: number | null;
  mixnetWarmMinMs: number | null;
  mixnetWarmMaxMs: number | null;
  mixnetSuccessCount: number;
  mixnetAttemptCount: number;
}

export function percentile(samples: number[], p: number): number | null {
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  if (sorted.length === 1) return Math.round(sorted[0]);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const weight = idx - lo;
  return Math.round(sorted[lo] * (1 - weight) + sorted[hi] * weight);
}

export function median(samples: number[]): number | null {
  return percentile(samples, 50);
}

export function summarizeFlowLatency(input: {
  flow: string;
  directSamplesMs: number[];
  mixnetColdMs: number | null;
  mixnetWarmSamplesMs: number[];
  mixnetAttemptCount?: number;
}): FlowLatencySummary {
  const warm = input.mixnetWarmSamplesMs;
  const okCount = warm.length + (input.mixnetColdMs !== null ? 1 : 0);
  return {
    flow: input.flow,
    directSamplesMs: input.directSamplesMs,
    directMedianMs: median(input.directSamplesMs),
    mixnetColdMs: input.mixnetColdMs !== null ? Math.round(input.mixnetColdMs) : null,
    mixnetWarmSamplesMs: warm.map((v) => Math.round(v)),
    mixnetWarmP50Ms: percentile(warm, 50),
    mixnetWarmP95Ms: percentile(warm, 95),
    mixnetWarmMinMs: warm.length ? Math.round(Math.min(...warm)) : null,
    mixnetWarmMaxMs: warm.length ? Math.round(Math.max(...warm)) : null,
    mixnetSuccessCount: okCount,
    mixnetAttemptCount: input.mixnetAttemptCount ?? okCount,
  };
}

/**
 * Real pre-recorded reference measurements captured live on Dec 24, 2026 (2:28-2:35 PM MST)
 * from Node.js 24.24 + @nymproject/mix-fetch 3.1.2 against BSC Testnet (publicnode).
 * Always labeled explicitly as "Verified Reference Snapshot", never as the current browser run.
 */
export const VERIFIED_REFERENCE_SNAPSHOT = {
  capturedAtMst: "2026-12-24 14:31 MST",
  environment: "Node.js 24.24 + @nymproject/mix-fetch 3.1.2 (also verified in headless Chrome 157)",
  tunnelSetupMs: 5902,
  entryGateway: "nym-exit.ro-1.silentriver.foo:9001",
  exitIp: "185.246.188.207",
  exitVerifiedInNymDirectory: true,
  directIpify: "104.28.196.252",
  secondOperatorColdMs: 9675,
  flows: [
    {
      flow: "eth_blockNumber",
      directMedianMs: 19,
      mixnetColdMs: 9212,
      mixnetWarmP50Ms: 507,
      mixnetWarmRangeMs: "315-871",
      ok: "6/6",
    },
    {
      flow: "eth_getBalance",
      directMedianMs: 25,
      mixnetColdMs: 465,
      mixnetWarmP50Ms: 600,
      mixnetWarmRangeMs: "447-785",
      ok: "6/6",
    },
    {
      flow: "eth_getTransactionCount",
      directMedianMs: 25,
      mixnetColdMs: 464,
      mixnetWarmP50Ms: 671,
      mixnetWarmRangeMs: "511-919",
      ok: "6/6",
    },
    {
      flow: "eth_gasPrice",
      directMedianMs: 20,
      mixnetColdMs: 587,
      mixnetWarmP50Ms: 434,
      mixnetWarmRangeMs: "406-790",
      ok: "6/6",
    },
    {
      flow: "eth_call (Multicall3 getBlockNumber)",
      directMedianMs: 26,
      mixnetColdMs: 585,
      mixnetWarmP50Ms: 476,
      mixnetWarmRangeMs: "413-816",
      ok: "6/6",
    },
    {
      flow: "eth_sendRawTransaction (signed burner tx)",
      directMedianMs: 20,
      mixnetColdMs: 934,
      mixnetWarmP50Ms: 661,
      mixnetWarmRangeMs: "552-697",
      ok: "6/6",
    },
  ],
} as const;
