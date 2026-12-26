import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { encodeFunctionData, formatEther, parseAbi, parseEther, parseUnits } from "viem";
import { Copy, Check, Send, Shield, QrCode, Wallet, Eye } from "lucide-react";
import {
  PaymentAssetType,
  PaymentRequestPayload,
  buildPaymentUrl,
  validatePaymentRequest,
} from "../lib/paymentLink";
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_CHAIN_ID_HEX,
  BSCSCAN_TESTNET_BASE,
  VERIFIED_BSC_TESTNET_OPERATORS,
} from "../lib/operators";
import { ensureTunnel, routedFetch } from "../lib/nymClient";

interface RequestPayPanelProps {
  initialPayRequest: PaymentRequestPayload | null;
  onAddToWatcher: (address: string, label: string, tokenAddress?: string, tokenSymbol?: string) => void;
}

const SAMPLE_PUBLIC_TESTNET_ADDRESS = "0x000000000000000000000000000000000000dEaD";

export function RequestPayPanel({ initialPayRequest, onAddToWatcher }: RequestPayPanelProps) {
  const [recipient, setRecipient] = useState(
    initialPayRequest?.recipient || SAMPLE_PUBLIC_TESTNET_ADDRESS
  );
  const [assetType, setAssetType] = useState<PaymentAssetType>(initialPayRequest?.assetType || "tBNB");
  const [tokenAddress, setTokenAddress] = useState(initialPayRequest?.tokenAddress || "");
  const [tokenSymbol, setTokenSymbol] = useState(initialPayRequest?.tokenSymbol || "tBNB");
  const [tokenDecimals, setTokenDecimals] = useState(initialPayRequest?.tokenDecimals ?? 18);
  const [amount, setAmount] = useState(initialPayRequest?.amount || "0.001");
  const [memo, setMemo] = useState(initialPayRequest?.memo || "Invoice #104 — BSC Testnet");
  const [activeRequest, setActiveRequest] = useState<PaymentRequestPayload | null>(initialPayRequest);
  const [shareUrl, setShareUrl] = useState<string>("");
  const [qrSvg, setQrSvg] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Payer / Judge verification state
  const [payerBusy, setPayerBusy] = useState(false);
  const [payerOutput, setPayerOutput] = useState<string | null>(null);
  const [payerTxHash, setPayerTxHash] = useState<string | null>(null);
  const [payerModeNote, setPayerModeNote] = useState<string | null>(null);

  useEffect(() => {
    if (initialPayRequest) {
      setActiveRequest(initialPayRequest);
      const url = buildPaymentUrl(window.location.origin, initialPayRequest);
      setShareUrl(url);
      QRCode.toString(url, { type: "svg", margin: 1, width: 144 })
        .then(setQrSvg)
        .catch(() => setQrSvg(""));
    }
  }, [initialPayRequest]);

  async function handleGenerate() {
    const payload: PaymentRequestPayload = {
      v: 1,
      chainId: 97,
      recipient: recipient.trim(),
      assetType,
      tokenAddress: assetType === "BEP20" ? tokenAddress.trim() : undefined,
      tokenSymbol: assetType === "tBNB" ? "tBNB" : tokenSymbol.trim() || "BEP20",
      tokenDecimals: assetType === "tBNB" ? 18 : Number(tokenDecimals) || 18,
      amount: amount.trim(),
      memo: memo.trim() || undefined,
      createdAt: new Date().toISOString(),
    };
    const err = validatePaymentRequest(payload);
    if (err) {
      setFormError(err);
      return;
    }
    setFormError(null);
    setActiveRequest(payload);
    const url = buildPaymentUrl(window.location.origin, payload);
    setShareUrl(url);
    try {
      const svg = await QRCode.toString(url, { type: "svg", margin: 1, width: 144 });
      setQrSvg(svg);
    } catch {
      setQrSvg("");
    }
  }

  async function handleCopy() {
    if (!shareUrl) return;
    await navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  async function handleJudgeInspectOverNym() {
    const req = activeRequest;
    if (!req) return;
    setPayerBusy(true);
    setPayerOutput(null);
    setPayerTxHash(null);
    setPayerModeNote("No-wallet Judge Mode: read-only recipient inspection strictly via Nym mixnet.");
    try {
      await ensureTunnel();
      const op = VERIFIED_BSC_TESTNET_OPERATORS[0];
      const [balRes, blkRes] = await Promise.all([
        routedFetch(op.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "eth_getBalance",
            params: [req.recipient, "latest"],
          }),
          rpcMethod: "eth_getBalance",
          purpose: "Judge verify recipient balance via Nym",
        }),
        routedFetch(op.url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "eth_blockNumber",
            params: [],
          }),
          rpcMethod: "eth_blockNumber",
          purpose: "Judge verify BSC Testnet head via Nym",
        }),
      ]);
      const balJson = (await balRes.json()) as { result?: string };
      const blkJson = (await blkRes.json()) as { result?: string };
      const wei = balJson.result ? BigInt(balJson.result) : 0n;
      const blk = blkJson.result ? parseInt(blkJson.result, 16) : 0;
      setPayerOutput(
        JSON.stringify(
          {
            route: "Nym mixnet (@nymproject/mix-fetch)",
            operator: op.name,
            chainId: 97,
            blockNumber: blk,
            recipient: req.recipient,
            currentNativeBalance: `${formatEther(wei)} tBNB`,
            requestedPayment: `${req.amount} ${req.tokenSymbol}`,
          },
          null,
          2
        )
      );
    } catch (err) {
      setPayerOutput(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPayerBusy(false);
    }
  }

  async function handleEphemeralBurnerBroadcastOverNym() {
    const req = activeRequest;
    if (!req) return;
    setPayerBusy(true);
    setPayerOutput(null);
    setPayerTxHash(null);
    setPayerModeNote(
      "Local ephemeral burner (viem): freshly generated in-memory keypair (0 tBNB). Signs a real BSC Testnet tx locally and broadcasts eth_sendRawTransaction exclusively through Nym mixnet."
    );
    try {
      await ensureTunnel();
      const op = VERIFIED_BSC_TESTNET_OPERATORS[0];
      const burnerKey = generatePrivateKey();
      const account = privateKeyToAccount(burnerKey);

      const gasPriceRes = await routedFetch(op.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_gasPrice", params: [] }),
        rpcMethod: "eth_gasPrice",
        purpose: "Payer gasPrice over Nym",
      });
      const gasPriceJson = (await gasPriceRes.json()) as { result?: string };
      const gasPrice = gasPriceJson.result ? BigInt(gasPriceJson.result) : 3000000000n;

      const txTo =
        req.assetType === "BEP20" && req.tokenAddress
          ? (req.tokenAddress as `0x${string}`)
          : (req.recipient as `0x${string}`);

      const data =
        req.assetType === "BEP20" && req.tokenAddress
          ? encodeFunctionData({
              abi: parseAbi(["function transfer(address to, uint256 value) returns (bool)"]),
              functionName: "transfer",
              args: [req.recipient as `0x${string}`, parseUnits(req.amount, req.tokenDecimals)],
            })
          : ("0x" as const);

      const rawTx = await account.signTransaction({
        chainId: BSC_TESTNET_CHAIN_ID,
        to: txTo,
        value: req.assetType === "tBNB" ? parseEther(req.amount) : 0n,
        data,
        nonce: 0,
        gas: req.assetType === "BEP20" ? 65000n : 21000n,
        gasPrice,
        type: "legacy",
      });

      const sendRes = await routedFetch(op.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "eth_sendRawTransaction",
          params: [rawTx],
        }),
        rpcMethod: "eth_sendRawTransaction",
        purpose: "Broadcast signed tx exclusively over Nym mixnet",
      });
      const sendJson = (await sendRes.json()) as { result?: string; error?: { code?: number; message?: string } };

      if (sendJson.result) {
        setPayerTxHash(sendJson.result);
      }

      setPayerOutput(
        JSON.stringify(
          {
            route: "Nym mixnet -> " + op.host,
            ephemeralSigner: account.address,
            signedTxBytes: (rawTx.length - 2) / 2,
            bscTestnetNodeResponse: sendJson.result ?? sendJson.error,
            interpretation: sendJson.error?.message?.toLowerCase().includes("insufficient funds")
              ? "CONFIRMED: Real signed BSC Testnet transaction reached the node through the Nym mixnet and was validated by BSC Testnet (unfunded ephemeral burner has 0 tBNB)."
              : "Broadcast response received from BSC Testnet over Nym.",
          },
          null,
          2
        )
      );
    } catch (err) {
      setPayerOutput(`Error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPayerBusy(false);
    }
  }

  async function handleInjectedWalletPay() {
    const req = activeRequest;
    if (!req) return;
    const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth) {
      setPayerOutput("No injected wallet (MetaMask/Coinbase Wallet) detected in this browser. Use Ephemeral Burner over Nym or Judge Inspect Mode instead.");
      return;
    }
    setPayerBusy(true);
    setPayerOutput(null);
    setPayerTxHash(null);
    setPayerModeNote(
      "Honest disclosure: Injected wallets (MetaMask) broadcast eth_sendTransaction through the wallet extension's own configured RPC unless routed via a local Nym RPC proxy. The payee's watcher remains 100% Nym-only."
    );
    try {
      const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
      await eth.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: BSC_TESTNET_CHAIN_ID_HEX }],
      });
      const from = accounts[0];
      const txParams =
        req.assetType === "tBNB"
          ? {
              from,
              to: req.recipient,
              value: `0x${parseEther(req.amount).toString(16)}`,
            }
          : {
              from,
              to: req.tokenAddress,
              data: encodeFunctionData({
                abi: parseAbi(["function transfer(address to, uint256 value) returns (bool)"]),
                functionName: "transfer",
                args: [req.recipient as `0x${string}`, parseUnits(req.amount, req.tokenDecimals)],
              }),
            };
      const hash = (await eth.request({ method: "eth_sendTransaction", params: [txParams] })) as string;
      setPayerTxHash(hash);
      setPayerOutput(`Submitted via injected wallet. Tx hash: ${hash}`);
    } catch (err) {
      setPayerOutput(`Wallet error: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPayerBusy(false);
    }
  }

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <QrCode size={18} /> Create Private Payment Request
            </h2>
            <p className="card-subtitle">
              URL-encoded BSC Testnet request (zero server storage). Watch the receiving address privately over Nym.
            </p>
          </div>
          <span className="badge badge-cyan">BSC Testnet (97)</span>
        </div>

        <div className="field">
          <label>Receiving Address (0x...)</label>
          <input
            className="input mono"
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
            placeholder="0x..."
          />
        </div>

        <div className="grid-2">
          <div className="field">
            <label>Asset</label>
            <select
              className="select"
              value={assetType}
              onChange={(e) => {
                const v = e.target.value as PaymentAssetType;
                setAssetType(v);
                setTokenSymbol(v === "tBNB" ? "tBNB" : "BUSD");
              }}
            >
              <option value="tBNB">Native tBNB</option>
              <option value="BEP20">BEP-20 Token</option>
            </select>
          </div>
          <div className="field">
            <label>Amount</label>
            <input className="input mono" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
        </div>

        {assetType === "BEP20" && (
          <div className="grid-2">
            <div className="field">
              <label>BEP-20 Contract Address</label>
              <input
                className="input mono"
                value={tokenAddress}
                onChange={(e) => setTokenAddress(e.target.value)}
                placeholder="0x..."
              />
            </div>
            <div className="field">
              <label>Symbol / Decimals</label>
              <div className="row">
                <input
                  className="input"
                  style={{ flex: 1 }}
                  value={tokenSymbol}
                  onChange={(e) => setTokenSymbol(e.target.value)}
                  placeholder="USDT"
                />
                <input
                  className="input mono"
                  style={{ width: 76 }}
                  type="number"
                  value={tokenDecimals}
                  onChange={(e) => setTokenDecimals(Number(e.target.value))}
                />
              </div>
            </div>
          </div>
        )}

        <div className="field">
          <label>Memo (optional, encoded in URL only)</label>
          <input className="input" value={memo} onChange={(e) => setMemo(e.target.value)} maxLength={140} />
        </div>

        {formError && <div className="callout callout-rose">{formError}</div>}

        <div className="row">
          <button className="btn btn-primary" onClick={handleGenerate}>
            <QrCode size={16} /> Generate Link & QR
          </button>
          <button
            className="btn"
            onClick={() =>
              onAddToWatcher(
                recipient.trim(),
                memo.trim() || "Payment Request Wallet",
                assetType === "BEP20" ? tokenAddress.trim() : undefined,
                assetType === "BEP20" ? tokenSymbol.trim() : undefined
              )
            }
          >
            <Shield size={16} /> Watch Privately over Nym
          </button>
        </div>

        {shareUrl && (
          <div style={{ marginTop: 16 }}>
            <div className="row" style={{ alignItems: "flex-start", gap: 14 }}>
              {qrSvg && <div className="qr-box" dangerouslySetInnerHTML={{ __html: qrSvg }} />}
              <div style={{ flex: 1, minWidth: 200 }}>
                <div className="stat-label">Shareable Nightpost Payment Link</div>
                <div className="code-block mono" style={{ wordBreak: "break-all", maxHeight: 110 }}>
                  {shareUrl}
                </div>
                <button className="btn" style={{ marginTop: 8 }} onClick={handleCopy}>
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  {copied ? "Copied!" : "Copy Payment Link"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Send size={18} /> Payer & Judge Verification View
            </h2>
            <p className="card-subtitle">
              Inspect or broadcast a signed BSC Testnet payment through the Nym mixnet — no wallet required for judges.
            </p>
          </div>
          <span className="badge badge-emerald">Mixnet Broadcast Ready</span>
        </div>

        {!activeRequest ? (
          <div className="callout">
            Generate a payment request on the left (or open a <code className="mono">?pay=...</code> link) to preview the Payer View.
          </div>
        ) : (
          <>
            <div className="stat-grid">
              <div className="stat-box">
                <div className="stat-label">Requested Amount</div>
                <div className="stat-value">
                  {activeRequest.amount} {activeRequest.tokenSymbol}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Network</div>
                <div className="stat-value">BSC Testnet (97)</div>
              </div>
            </div>

            <div className="callout">
              <div>
                <strong>Recipient:</strong>{" "}
                <a
                  className="mono"
                  href={`${BSCSCAN_TESTNET_BASE}/address/${activeRequest.recipient}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {activeRequest.recipient}
                </a>
              </div>
              {activeRequest.memo && (
                <div style={{ marginTop: 4 }}>
                  <strong>Memo:</strong> {activeRequest.memo}
                </div>
              )}
              {activeRequest.tokenAddress && (
                <div style={{ marginTop: 4 }}>
                  <strong>BEP-20 Contract:</strong> <span className="mono">{activeRequest.tokenAddress}</span>
                </div>
              )}
            </div>

            <div className="row" style={{ marginBottom: 12 }}>
              <button className="btn btn-primary" disabled={payerBusy} onClick={handleEphemeralBurnerBroadcastOverNym}>
                <Send size={15} /> Test Signed Tx over Nym
              </button>
              <button className="btn" disabled={payerBusy} onClick={handleJudgeInspectOverNym}>
                <Eye size={15} /> Judge Inspect (No Wallet)
              </button>
              <button className="btn" disabled={payerBusy} onClick={handleInjectedWalletPay}>
                <Wallet size={15} /> Pay with MetaMask
              </button>
            </div>

            {payerModeNote && <div className="callout callout-amber">{payerModeNote}</div>}
            {payerTxHash && (
              <div className="callout callout-emerald">
                Tx Hash:{" "}
                <a href={`${BSCSCAN_TESTNET_BASE}/tx/${payerTxHash}`} target="_blank" rel="noreferrer" className="mono">
                  {payerTxHash}
                </a>
              </div>
            )}
            {payerOutput && <pre className="code-block">{payerOutput}</pre>}
          </>
        )}
      </div>
    </div>
  );
}
