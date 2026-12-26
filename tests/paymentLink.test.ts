import { describe, it, expect } from "vitest";
import {
  PaymentRequestPayload,
  buildPaymentUrl,
  decodePaymentRequest,
  encodePaymentRequest,
  validatePaymentRequest,
} from "../src/lib/paymentLink";

describe("Payment request link encoding & decoding", () => {
  it("round-trips a native tBNB payment request cleanly", () => {
    const payload: PaymentRequestPayload = {
      v: 1,
      chainId: 97,
      recipient: "0x000000000000000000000000000000000000dEaD",
      assetType: "tBNB",
      tokenSymbol: "tBNB",
      tokenDecimals: 18,
      amount: "0.025",
      memo: "Invoice #42",
      createdAt: "2026-12-24T21:00:00.000Z",
    };
    const encoded = encodePaymentRequest(payload);
    expect(encoded).not.toContain("+");
    expect(encoded).not.toContain("/");
    const decoded = decodePaymentRequest(encoded);
    expect(decoded).toEqual(payload);

    const url = buildPaymentUrl("https://nightpost-bnb.netlify.app", payload);
    expect(url).toBe(`https://nightpost-bnb.netlify.app/?pay=${encoded}`);
  });

  it("round-trips a BEP-20 payment request", () => {
    const payload: PaymentRequestPayload = {
      v: 1,
      chainId: 97,
      recipient: "0x000000000000000000000000000000000000dEaD",
      assetType: "BEP20",
      tokenAddress: "0xcA11bde05977b3631167028862bE2a173976CA11",
      tokenSymbol: "tUSDT",
      tokenDecimals: 6,
      amount: "12.5",
      createdAt: "2026-12-24T21:00:00.000Z",
    };
    const decoded = decodePaymentRequest(encodePaymentRequest(payload));
    expect(decoded.tokenAddress).toBe(payload.tokenAddress);
    expect(decoded.tokenDecimals).toBe(6);
  });

  it("rejects invalid addresses, zero amounts, and missing BEP-20 contracts", () => {
    expect(validatePaymentRequest({ recipient: "0xbad", assetType: "tBNB", amount: "1" })).toBeTruthy();
    expect(
      validatePaymentRequest({
        recipient: "0x000000000000000000000000000000000000dEaD",
        assetType: "tBNB",
        amount: "0",
      })
    ).toBeTruthy();
    expect(
      validatePaymentRequest({
        recipient: "0x000000000000000000000000000000000000dEaD",
        assetType: "BEP20",
        amount: "5",
      })
    ).toBeTruthy();
  });
});
