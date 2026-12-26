import { describe, it, expect } from "vitest";
import {
  VERIFIED_BSC_TESTNET_OPERATORS,
  assignOperatorsToWallets,
  isValidEvmAddress,
} from "../src/lib/operators";

describe("Per-wallet RPC operator isolation", () => {
  it("exposes 6 verified BSC Testnet (chainId 0x61) operators", () => {
    expect(VERIFIED_BSC_TESTNET_OPERATORS).toHaveLength(6);
    for (const op of VERIFIED_BSC_TESTNET_OPERATORS) {
      expect(op.chainIdHex).toBe("0x61");
      expect(op.url.startsWith("https://")).toBe(true);
    }
  });

  it("assigns first 4 wallets to 4 distinct endpoints AND 4 distinct legal entities", () => {
    const analysis = assignOperatorsToWallets([
      { address: "0x0000000000000000000000000000000000000001", label: "W1" },
      { address: "0x0000000000000000000000000000000000000002", label: "W2" },
      { address: "0x0000000000000000000000000000000000000003", label: "W3" },
      { address: "0x0000000000000000000000000000000000000004", label: "W4" },
    ]);
    expect(analysis.uniqueEndpointsUsed).toBe(4);
    expect(analysis.uniqueLegalEntitiesUsed).toBe(4);
    expect(analysis.hasEndpointCollision).toBe(false);
    expect(analysis.hasLegalEntityOverlap).toBe(false);
    expect(analysis.caveat).toBeNull();
  });

  it("flags organizational overlap honestly when watching 5 wallets (>4 legal entities)", () => {
    const analysis = assignOperatorsToWallets([
      { address: "0x0000000000000000000000000000000000000001", label: "W1" },
      { address: "0x0000000000000000000000000000000000000002", label: "W2" },
      { address: "0x0000000000000000000000000000000000000003", label: "W3" },
      { address: "0x0000000000000000000000000000000000000004", label: "W4" },
      { address: "0x0000000000000000000000000000000000000005", label: "W5" },
    ]);
    expect(analysis.uniqueEndpointsUsed).toBe(5);
    expect(analysis.uniqueLegalEntitiesUsed).toBe(4);
    expect(analysis.hasEndpointCollision).toBe(false);
    expect(analysis.hasLegalEntityOverlap).toBe(true);
    expect(analysis.caveat).toContain("BNB Chain Foundation");
  });

  it("detects endpoint collision when watching 7 wallets (>6 endpoints)", () => {
    const wallets = Array.from({ length: 7 }, (_, i) => ({
      address: `0x000000000000000000000000000000000000000${i + 1}`,
      label: `W${i + 1}`,
    }));
    const analysis = assignOperatorsToWallets(wallets);
    expect(analysis.uniqueEndpointsUsed).toBe(6);
    expect(analysis.hasEndpointCollision).toBe(true);
    expect(analysis.caveat).toContain("share an endpoint");
  });

  it("validates 0x EVM addresses strictly", () => {
    expect(isValidEvmAddress("0xcA11bde05977b3631167028862bE2a173976CA11")).toBe(true);
    expect(isValidEvmAddress("0x1234")).toBe(false);
    expect(isValidEvmAddress("not-an-address")).toBe(false);
  });
});
