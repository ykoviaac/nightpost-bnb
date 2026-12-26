import { isValidEvmAddress } from "./operators";

export type PaymentAssetType = "tBNB" | "BEP20";

export interface PaymentRequestPayload {
  v: 1;
  chainId: 97;
  recipient: string;
  assetType: PaymentAssetType;
  tokenAddress?: string;
  tokenSymbol: string;
  tokenDecimals: number;
  amount: string;
  memo?: string;
  createdAt: string;
}

function toBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function validatePaymentRequest(req: Partial<PaymentRequestPayload>): string | null {
  if (!req.recipient || !isValidEvmAddress(req.recipient)) {
    return "Recipient must be a valid 0x EVM address (40 hex characters).";
  }
  if (req.assetType !== "tBNB" && req.assetType !== "BEP20") {
    return "Asset type must be tBNB or BEP20.";
  }
  if (req.assetType === "BEP20") {
    if (!req.tokenAddress || !isValidEvmAddress(req.tokenAddress)) {
      return "BEP-20 payments require a valid 0x token contract address.";
    }
  }
  if (!req.amount || !/^\d+(\.\d{1,18})?$/.test(req.amount.trim()) || Number(req.amount) <= 0) {
    return "Amount must be a positive decimal number.";
  }
  if (req.memo && req.memo.length > 140) {
    return "Memo must be 140 characters or fewer.";
  }
  return null;
}

export function encodePaymentRequest(req: PaymentRequestPayload): string {
  const err = validatePaymentRequest(req);
  if (err) throw new Error(err);
  return toBase64Url(JSON.stringify(req));
}

export function decodePaymentRequest(encoded: string): PaymentRequestPayload {
  const raw = fromBase64Url(encoded.trim());
  const parsed = JSON.parse(raw) as PaymentRequestPayload;
  if (parsed.v !== 1 || parsed.chainId !== 97) {
    throw new Error("Unsupported payment request version or chainId (expected v1 / BSC Testnet 97).");
  }
  const err = validatePaymentRequest(parsed);
  if (err) throw new Error(err);
  return parsed;
}

export function buildPaymentUrl(origin: string, req: PaymentRequestPayload): string {
  const token = encodePaymentRequest(req);
  return `${origin.replace(/\/$/, "")}/?pay=${token}`;
}
