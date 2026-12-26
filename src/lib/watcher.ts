import { encodeFunctionData, decodeFunctionResult, formatEther, formatUnits, parseAbi } from "viem";
import { MULTICALL3_ADDRESS, RpcOperator, normalizeAddress } from "./operators";
import { routedFetch } from "./nymClient";

const MULTICALL3_ABI = parseAbi([
  "function getBlockNumber() view returns (uint256 blockNumber)",
  "function getEthBalance(address addr) view returns (uint256 balance)",
  "function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)",
]);

const ERC20_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
]);

// keccak256("Transfer(address,address,uint256)")
export const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef" as const;

export interface WatchedWallet {
  id: string;
  label: string;
  address: string;
  pinnedOperatorId?: string;
  tokenAddress?: string;
  tokenSymbol?: string;
  tokenDecimals?: number;
  expectedAmount?: string;
}

export interface DetectedTransfer {
  txHash: string;
  blockNumber: number;
  from: string;
  to: string;
  amountFormatted: string;
  symbol: string;
}

export interface WalletPollSnapshot {
  walletId: string;
  address: string;
  operatorId: string;
  operatorName: string;
  blockNumber: bigint;
  nativeBalanceWei: bigint;
  nativeBalanceFormatted: string;
  tokenBalanceRaw: bigint | null;
  tokenBalanceFormatted: string | null;
  recentTransfers: DetectedTransfer[];
  polledAt: string;
  latencyMs: number;
  usedMulticall3: boolean;
}

export function padAddressTopic(address: string): string {
  const clean = normalizeAddress(address).replace(/^0x/, "");
  return `0x${clean.padStart(64, "0")}`;
}

export function buildMulticall3PollCalldata(address: string, tokenAddress?: string): `0x${string}` {
  const calls: Array<{ target: `0x${string}`; allowFailure: boolean; callData: `0x${string}` }> = [
    {
      target: MULTICALL3_ADDRESS,
      allowFailure: false,
      callData: encodeFunctionData({
        abi: MULTICALL3_ABI,
        functionName: "getBlockNumber",
      }),
    },
    {
      target: MULTICALL3_ADDRESS,
      allowFailure: false,
      callData: encodeFunctionData({
        abi: MULTICALL3_ABI,
        functionName: "getEthBalance",
        args: [address as `0x${string}`],
      }),
    },
  ];

  if (tokenAddress && /^0x[0-9a-fA-F]{40}$/.test(tokenAddress)) {
    calls.push({
      target: tokenAddress as `0x${string}`,
      allowFailure: true,
      callData: encodeFunctionData({
        abi: ERC20_ABI,
        functionName: "balanceOf",
        args: [address as `0x${string}`],
      }),
    });
  }

  return encodeFunctionData({
    abi: MULTICALL3_ABI,
    functionName: "aggregate3",
    args: [calls],
  });
}

export function decodeMulticall3PollResult(
  rawHex: `0x${string}`,
  tokenDecimals = 18
): {
  blockNumber: bigint;
  nativeBalanceWei: bigint;
  tokenBalanceRaw: bigint | null;
  tokenBalanceFormatted: string | null;
} {
  const results = decodeFunctionResult({
    abi: MULTICALL3_ABI,
    functionName: "aggregate3",
    data: rawHex,
  }) as readonly { success: boolean; returnData: `0x${string}` }[];

  const blockNumber = decodeFunctionResult({
    abi: MULTICALL3_ABI,
    functionName: "getBlockNumber",
    data: results[0].returnData,
  }) as bigint;

  const nativeBalanceWei = decodeFunctionResult({
    abi: MULTICALL3_ABI,
    functionName: "getEthBalance",
    data: results[1].returnData,
  }) as bigint;

  let tokenBalanceRaw: bigint | null = null;
  let tokenBalanceFormatted: string | null = null;

  if (results[2] && results[2].success && results[2].returnData !== "0x") {
    tokenBalanceRaw = decodeFunctionResult({
      abi: ERC20_ABI,
      functionName: "balanceOf",
      data: results[2].returnData,
    }) as bigint;
    tokenBalanceFormatted = formatUnits(tokenBalanceRaw, tokenDecimals);
  }

  return {
    blockNumber,
    nativeBalanceWei,
    tokenBalanceRaw,
    tokenBalanceFormatted,
  };
}

/**
 * Computes a jittered poll delay around baseMs (default 15,000 ms +/- 30%)
 * to reduce regular polling cadence fingerprinting.
 */
export function nextJitteredIntervalMs(baseMs = 15000, jitterRatio = 0.3, rng = Math.random): number {
  const delta = (rng() * 2 - 1) * jitterRatio;
  return Math.max(2000, Math.round(baseMs * (1 + delta)));
}

/**
 * Polls a single watched wallet EXCLUSIVELY through the Nym mixnet against its pinned RPC operator.
 * Batches blockNumber + native balance + optional BEP-20 balance into ONE Multicall3 eth_call round trip.
 */
export async function pollWatchedWallet(
  wallet: WatchedWallet,
  operator: RpcOperator,
  fetchFn: typeof routedFetch = routedFetch
): Promise<WalletPollSnapshot> {
  const t0 = performance.now();
  const calldata = buildMulticall3PollCalldata(wallet.address, wallet.tokenAddress);

  const rpcPayload = {
    jsonrpc: "2.0",
    id: 1,
    method: "eth_call",
    params: [{ to: MULTICALL3_ADDRESS, data: calldata }, "latest"],
  };

  const res = await fetchFn(operator.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(rpcPayload),
    rpcMethod: "eth_call(Multicall3)",
    purpose: `Watch ${wallet.label} via isolated operator ${operator.name}`,
  });

  const json = (await res.json()) as { result?: `0x${string}`; error?: { message?: string } };
  if (!json.result || json.error) {
    throw new Error(json.error?.message || `Multicall3 poll failed on ${operator.name}`);
  }

  const decoded = decodeMulticall3PollResult(json.result, wallet.tokenDecimals ?? 18);
  const recentTransfers: DetectedTransfer[] = [];

  // If a BEP-20 token is configured, query Transfer logs to this watched address on the same pinned operator
  if (wallet.tokenAddress && /^0x[0-9a-fA-F]{40}$/.test(wallet.tokenAddress)) {
    const fromBlock = decoded.blockNumber > 1000n ? decoded.blockNumber - 1000n : 0n;
    const logsRes = await fetchFn(operator.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "eth_getLogs",
        params: [
          {
            address: wallet.tokenAddress,
            fromBlock: `0x${fromBlock.toString(16)}`,
            toBlock: "latest",
            topics: [ERC20_TRANSFER_TOPIC, null, padAddressTopic(wallet.address)],
          },
        ],
      }),
      rpcMethod: "eth_getLogs(Transfer)",
      purpose: `BEP-20 Transfer log scan for ${wallet.label} via ${operator.name}`,
    });

    const logsJson = (await logsRes.json()) as {
      result?: Array<{
        transactionHash: string;
        blockNumber: string;
        topics: string[];
        data: string;
      }>;
    };

    if (Array.isArray(logsJson.result)) {
      for (const log of logsJson.result.slice(-5).reverse()) {
        const fromHex = log.topics?.[1] ? `0x${log.topics[1].slice(-40)}` : "0x0000000000000000000000000000000000000000";
        const val = log.data && log.data !== "0x" ? BigInt(log.data) : 0n;
        recentTransfers.push({
          txHash: log.transactionHash,
          blockNumber: parseInt(log.blockNumber, 16),
          from: fromHex,
          to: wallet.address,
          amountFormatted: formatUnits(val, wallet.tokenDecimals ?? 18),
          symbol: wallet.tokenSymbol || "BEP20",
        });
      }
    }
  }

  return {
    walletId: wallet.id,
    address: wallet.address,
    operatorId: operator.id,
    operatorName: operator.name,
    blockNumber: decoded.blockNumber,
    nativeBalanceWei: decoded.nativeBalanceWei,
    nativeBalanceFormatted: formatEther(decoded.nativeBalanceWei),
    tokenBalanceRaw: decoded.tokenBalanceRaw,
    tokenBalanceFormatted: decoded.tokenBalanceFormatted,
    recentTransfers,
    polledAt: new Date().toISOString(),
    latencyMs: Math.round(performance.now() - t0),
    usedMulticall3: true,
  };
}
