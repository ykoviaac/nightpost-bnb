import { useState } from "react";
import { Server, ShieldCheck, AlertTriangle, Play, ExternalLink } from "lucide-react";
import { LiveWitnessProofResult, getWitnessBaseUrl, runLiveWitnessProof } from "../lib/witnessClient";
import { BSCSCAN_TESTNET_BASE } from "../lib/operators";

interface WitnessPanelProps {
  proof: LiveWitnessProofResult | null;
  onProofCaptured: (result: LiveWitnessProofResult) => void;
}

export function WitnessPanel({ proof, onProofCaptured }: WitnessPanelProps) {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const witnessUrl = getWitnessBaseUrl();

  async function handleRun() {
    setRunning(true);
    setError(null);
    try {
      const res = await runLiveWitnessProof(witnessUrl);
      onProofCaptured(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Server size={18} /> Live Server-Side Witness RPC Proof
            </h2>
            <p className="card-subtitle">
              Independent operator-side evidence: our hosted Netlify Witness RPC (<code className="mono">/api/witness</code>) forwards a real BSC Testnet JSON-RPC call, records the arriving IP, and verifies it live against Nym&apos;s official exit directory (<code className="mono">validator.nymtech.net</code>).
            </p>
          </div>
          <button className="btn btn-primary" disabled={running} onClick={handleRun}>
            <Play size={15} /> {running ? "Running Live Witness Proof..." : "Run Live Witness Proof"}
          </button>
        </div>

        <div className="callout">
          <strong>Endpoint:</strong> <code className="mono">{witnessUrl}</code> — Both the direct echo baseline (<code className="mono">GET ?mode=echo</code>) and the Nym-routed BSC Testnet RPC call (<code className="mono">POST eth_blockNumber</code>) hit this exact same endpoint so IP comparison is apples-to-apples.
        </div>

        {error && <div className="callout callout-rose">{error}</div>}

        {proof && (
          <>
            <div className="stat-grid">
              <div className="stat-box">
                <div className="stat-label">Direct Echo IP (Clearnet Baseline)</div>
                <div className="stat-value">{proof.directEcho.observedIp}</div>
                <div className="muted" style={{ fontSize: "0.74rem", marginTop: 4 }}>
                  {proof.directEcho.ipFamily} · {proof.directLatencyMs} ms
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Witness-Observed Nym Exit IP</div>
                <div className="stat-value" style={{ color: "#6ee7b7" }}>
                  {proof.mixnetRpcReceipt.observedIp}
                </div>
                <div className="muted" style={{ fontSize: "0.74rem", marginTop: 4 }}>
                  {proof.mixnetRpcReceipt.ipFamily} · {proof.mixnetLatencyMs} ms (upstream {proof.mixnetRpcReceipt.upstreamLatencyMs ?? "?"} ms)
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Nym Official Exit Directory Check</div>
                <div className="stat-value">
                  {proof.mixnetRpcReceipt.isRegisteredNymExit ? (
                    <span className="badge badge-emerald">
                      <ShieldCheck size={14} /> exit_ipr: true
                    </span>
                  ) : (
                    <span className="badge badge-amber">
                      <AlertTriangle size={14} /> Not matched
                    </span>
                  )}
                </div>
                <div className="muted" style={{ fontSize: "0.74rem", marginTop: 4 }}>
                  {proof.mixnetRpcReceipt.directoryTotalExitIpr} exit_ipr / {proof.mixnetRpcReceipt.directoryTotalNodes} nodes
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Live BSC Testnet Block via Witness</div>
                <div className="stat-value">
                  {proof.blockNumberDec ? (
                    <a
                      href={`${BSCSCAN_TESTNET_BASE}/block/${proof.blockNumberDec}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      #{proof.blockNumberDec} <ExternalLink size={13} />
                    </a>
                  ) : (
                    "n/a"
                  )}
                </div>
                <div className="muted" style={{ fontSize: "0.74rem", marginTop: 4 }}>
                  {proof.blockNumberHex || ""}
                </div>
              </div>
            </div>

            {proof.mixnetRpcReceipt.nymNode && (
              <div className="callout callout-emerald">
                <strong>Verified Nym Exit Gateway:</strong> Node #{proof.mixnetRpcReceipt.nymNode.nodeId} ·{" "}
                {proof.mixnetRpcReceipt.nymNode.hostname || "unnamed"} ({proof.mixnetRpcReceipt.nymNode.location || "unknown"}) ·
                v{proof.mixnetRpcReceipt.nymNode.buildVersion || "?"} · Ed25519:{" "}
                <code className="mono">{proof.mixnetRpcReceipt.nymNode.identityKey}</code>
              </div>
            )}

            <div className="card-subtitle" style={{ marginBottom: 6 }}>
              Timestamped Server-Side Witness Receipt (<code className="mono">{proof.mixnetRpcReceipt.signatureType}</code>):
            </div>
            <pre className="code-block">{JSON.stringify(proof.mixnetRpcReceipt, null, 2)}</pre>
          </>
        )}
      </div>
    </div>
  );
}
