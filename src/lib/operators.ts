export interface RpcOperator {
  id: string;
  name: string;
  legalEntity: string;
  url: string;
  host: string;
  chainIdHex: "0x61";
  isolationPriority: number;
  notes: string;
}

export const BSC_TESTNET_CHAIN_ID = 97;
export const BSC_TESTNET_CHAIN_ID_HEX = "0x61" as const;
export const MULTICALL3_ADDRESS = "0xcA11bde05977b3631167028862bE2a173976CA11" as const;
export const BSCSCAN_TESTNET_BASE = "https://testnet.bscscan.com";

/**
 * 6 BSC Testnet (chainId 97) RPC endpoints verified live against eth_chainId = 0x61.
 * Ordered so the first 4 assignments always hit 4 distinct legal entities before
 * reusing additional BNB Chain Foundation dataseed hosts.
 */
export const VERIFIED_BSC_TESTNET_OPERATORS: readonly RpcOperator[] = [
  {
    id: "publicnode",
    name: "PublicNode",
    legalEntity: "Allnodes Inc.",
    url: "https://bsc-testnet-rpc.publicnode.com",
    host: "bsc-testnet-rpc.publicnode.com",
    chainIdHex: "0x61",
    isolationPriority: 1,
    notes: "Independent infrastructure provider (Allnodes). Verified live over Nym mix-fetch.",
  },
  {
    id: "drpc",
    name: "dRPC",
    legalEntity: "dRPC / P2P.org",
    url: "https://bsc-testnet.drpc.org",
    host: "bsc-testnet.drpc.org",
    chainIdHex: "0x61",
    isolationPriority: 2,
    notes: "Decentralized RPC gateway operated independently from Allnodes and BNB Chain.",
  },
  {
    id: "thirdweb",
    name: "thirdweb RPC",
    legalEntity: "thirdweb",
    url: "https://97.rpc.thirdweb.com",
    host: "97.rpc.thirdweb.com",
    chainIdHex: "0x61",
    isolationPriority: 3,
    notes: "Independent RPC provider (thirdweb). Verified live Dec 24, 2026 ~2:52 PM MST: eth_chainId 0x61, Multicall3 eth_call 200, eth_getLogs 200. (Replaced ZAN, whose public BSC Testnet endpoint now rejects eth_call for unregistered accounts with HTTP 403.)",
  },

  {
    id: "bnb-s1",
    name: "BNB Dataseed S1",
    legalEntity: "BNB Chain Foundation",
    url: "https://data-seed-prebsc-1-s1.bnbchain.org:8545",
    host: "data-seed-prebsc-1-s1.bnbchain.org:8545",
    chainIdHex: "0x61",
    isolationPriority: 4,
    notes: "Official BNB Chain testnet dataseed (port 8545). Verified live over Nym mix-fetch.",
  },
  {
    id: "bnb-prebsc",
    name: "BNB PreBSC Dataseed",
    legalEntity: "BNB Chain Foundation",
    url: "https://bsc-prebsc-dataseed.bnbchain.org",
    host: "bsc-prebsc-dataseed.bnbchain.org",
    chainIdHex: "0x61",
    isolationPriority: 5,
    notes: "Distinct hostname, same organizational operator (BNB Chain Foundation) as S1.",
  },
  {
    id: "bnb-testnet",
    name: "BNB Testnet Dataseed",
    legalEntity: "BNB Chain Foundation",
    url: "https://bsc-testnet-dataseed.bnbchain.org",
    host: "bsc-testnet-dataseed.bnbchain.org",
    chainIdHex: "0x61",
    isolationPriority: 6,
    notes: "Distinct hostname, same organizational operator (BNB Chain Foundation) as S1.",
  },
] as const;

export interface WalletOperatorAssignment {
  address: string;
  label: string;
  operator: RpcOperator;
  sharesEndpointWith: string[];
  sharesLegalEntityWith: string[];
}

export interface IsolationAnalysis {
  assignments: WalletOperatorAssignment[];
  uniqueEndpointsUsed: number;
  uniqueLegalEntitiesUsed: number;
  hasEndpointCollision: boolean;
  hasLegalEntityOverlap: boolean;
  caveat: string | null;
}

export function normalizeAddress(address: string): string {
  return address.trim().toLowerCase();
}

export function isValidEvmAddress(address: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(address.trim());
}

/**
 * Deterministically assigns each watched wallet to a distinct verified RPC operator.
 * Prioritizes distinct legal entities first (Allnodes -> dRPC -> thirdweb -> BNB Chain),
 * then additional endpoints if >4 wallets are watched, and reports any overlap honestly.
 */
export function assignOperatorsToWallets(
  wallets: Array<{ address: string; label: string; pinnedOperatorId?: string }>,
  pool: readonly RpcOperator[] = VERIFIED_BSC_TESTNET_OPERATORS
): IsolationAnalysis {
  const sortedPool = [...pool].sort((a, b) => a.isolationPriority - b.isolationPriority);
  const usedEndpointCounts = new Map<string, number>();
  const usedEntityCounts = new Map<string, number>();
  const chosen: Array<{ address: string; label: string; operator: RpcOperator }> = [];

  for (const wallet of wallets) {
    let op: RpcOperator | undefined;
    if (wallet.pinnedOperatorId) {
      op = sortedPool.find((candidate) => candidate.id === wallet.pinnedOperatorId);
    }
    if (!op) {
      // 1) Strongly prefer an unused legal entity first (wallets 1-4 -> 4 distinct orgs)
      // 2) Then prefer unused endpoints (wallets 5-6 -> remaining distinct hostnames)
      // 3) Once all 6 endpoints are used, balance by fewest endpoint shares then fewest org shares
      op = [...sortedPool].sort((a, b) => {
        const entA = usedEntityCounts.get(a.legalEntity) ?? 0;
        const entB = usedEntityCounts.get(b.legalEntity) ?? 0;
        const unusedEntA = entA === 0 ? 0 : 1;
        const unusedEntB = entB === 0 ? 0 : 1;
        if (unusedEntA !== unusedEntB) return unusedEntA - unusedEntB;
        const endA = usedEndpointCounts.get(a.id) ?? 0;
        const endB = usedEndpointCounts.get(b.id) ?? 0;
        if (endA !== endB) return endA - endB;
        if (entA !== entB) return entA - entB;
        return a.isolationPriority - b.isolationPriority;
      })[0];
    }

    usedEndpointCounts.set(op.id, (usedEndpointCounts.get(op.id) ?? 0) + 1);
    usedEntityCounts.set(op.legalEntity, (usedEntityCounts.get(op.legalEntity) ?? 0) + 1);
    chosen.push({ address: wallet.address, label: wallet.label, operator: op });
  }

  const assignments: WalletOperatorAssignment[] = chosen.map((item) => {
    const norm = normalizeAddress(item.address);
    const sharesEndpointWith = chosen
      .filter((other) => normalizeAddress(other.address) !== norm && other.operator.id === item.operator.id)
      .map((other) => other.label);
    const sharesLegalEntityWith = chosen
      .filter(
        (other) =>
          normalizeAddress(other.address) !== norm &&
          other.operator.legalEntity === item.operator.legalEntity
      )
      .map((other) => other.label);

    return {
      address: item.address,
      label: item.label,
      operator: item.operator,
      sharesEndpointWith,
      sharesLegalEntityWith,
    };
  });

  const uniqueEndpointsUsed = new Set(assignments.map((a) => a.operator.id)).size;
  const uniqueLegalEntitiesUsed = new Set(assignments.map((a) => a.operator.legalEntity)).size;
  const hasEndpointCollision = assignments.some((a) => a.sharesEndpointWith.length > 0);
  const hasLegalEntityOverlap = assignments.some((a) => a.sharesLegalEntityWith.length > 0);

  let caveat: string | null = null;
  if (hasEndpointCollision) {
    caveat =
      "More wallets are watched than distinct RPC endpoints (6), so at least two wallets share an endpoint.";
  } else if (hasLegalEntityOverlap) {
    caveat =
      "All wallets use distinct hostnames, but >4 wallets requires assigning multiple BNB Chain Foundation dataseeds (same organizational operator).";
  }

  return {
    assignments,
    uniqueEndpointsUsed,
    uniqueLegalEntitiesUsed,
    hasEndpointCollision,
    hasLegalEntityOverlap,
    caveat,
  };
}


export const OPBNB_TESTNET_CHAIN_ID = 5611;
export const OPBNB_TESTNET_CHAIN_ID_HEX = "0x15eb" as const;
export const OPBNBSCAN_TESTNET_BASE = "https://testnet.opbnbscan.com";

export interface AuxiliaryBnbEndpoint {
  id: string;
  name: string;
  network: "opBNB Testnet" | "BSC Testnet MegaFuel" | "BSC Testnet WSS";
  legalEntity: string;
  url: string;
  host: string;
  chainIdHex: string;
  notes: string;
}

export const VERIFIED_OPBNB_TESTNET_OPERATORS: readonly AuxiliaryBnbEndpoint[] = [
  {
    id: "opbnb-publicnode",
    name: "opBNB Testnet (PublicNode)",
    network: "opBNB Testnet",
    legalEntity: "Allnodes Inc.",
    url: "https://opbnb-testnet-rpc.publicnode.com",
    host: "opbnb-testnet-rpc.publicnode.com",
    chainIdHex: "0x15eb",
    notes: "Independent opBNB L2 testnet RPC (chainId 5611) verified live over Nym mix-fetch.",
  },
  {
    id: "opbnb-bnb",
    name: "opBNB Testnet (BNB Chain)",
    network: "opBNB Testnet",
    legalEntity: "BNB Chain Foundation",
    url: "https://opbnb-testnet-rpc.bnbchain.org",
    host: "opbnb-testnet-rpc.bnbchain.org",
    chainIdHex: "0x15eb",
    notes: "Official BNB Chain opBNB testnet RPC (chainId 5611).",
  },
] as const;

export const MEGAFUEL_TESTNET_ENDPOINT: AuxiliaryBnbEndpoint = {
  id: "megafuel-testnet",
  name: "MegaFuel Paymaster (NodeReal)",
  network: "BSC Testnet MegaFuel",
  legalEntity: "NodeReal",
  url: "https://bsc-megafuel-testnet.nodereal.io",
  host: "bsc-megafuel-testnet.nodereal.io",
  chainIdHex: "0x61",
  notes: "BNB Chain MegaFuel gas-sponsorship paymaster RPC supporting pm_isSponsorable over Nym.",
};

export const BSC_TESTNET_WSS_ENDPOINT: AuxiliaryBnbEndpoint = {
  id: "publicnode-wss",
  name: "PublicNode BSC Testnet WSS",
  network: "BSC Testnet WSS",
  legalEntity: "Allnodes Inc.",
  url: "wss://bsc-testnet-rpc.publicnode.com",
  host: "bsc-testnet-rpc.publicnode.com",
  chainIdHex: "0x61",
  notes: "WebSocket JSON-RPC endpoint for @nymproject/mix-websocket over the Nym mixnet.",
};
