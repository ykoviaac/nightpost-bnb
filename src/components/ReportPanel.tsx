import { useState } from "react";
import { FileCheck2, Download, Play, ShieldAlert, Clock, CheckCircle2 } from "lucide-react";
import {
  BypassDrillResult,
  FlowLedgerEntry,
  runBypassDrill,
} from "../lib/nymClient";
import { LiveRoutingReport, runFullLiveRoutingReport } from "../lib/witnessClient";
import { VERIFIED_REFERENCE_SNAPSHOT } from "../lib/latency";

interface ReportPanelProps {
  ledger: FlowLedgerEntry[];
  liveReport: LiveRoutingReport | null;
  onReportGenerated: (report: LiveRoutingReport) => void;
}

export function ReportPanel({ ledger, liveReport, onReportGenerated }: ReportPanelProps) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [standaloneDrill, setStandaloneDrill] = useState<BypassDrillResult | null>(null);

  async function handleRunLiveReport() {
    setRunning(true);
    setError(null);
    try {
      const report = await runFullLiveRoutingReport((step) => setProgress(step));
      onReportGenerated(report);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  }

  async function handleStandaloneBypassDrill() {
    const res = await runBypassDrill();
    setStandaloneDrill(res);
  }

  function handleExportJson() {
    const payload = {
      app: "Nightpost",
      exportedAt: new Date().toISOString(),
      liveBrowserReport: liveReport,
      verifiedReferenceSnapshot: VERIFIED_REFERENCE_SNAPSHOT,
      flowLedger: ledger,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `nightpost-nym-routing-report-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const activeDrill = liveReport?.bypassDrill ?? standaloneDrill;

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <FileCheck2 size={18} /> 4-Part Nym Routing Report (Live In-Browser)
            </h2>
            <p className="card-subtitle">
              Measures real tunnel setup, cold first-host latency, warm p50/p95 across 4 BSC Testnet flows, server-side Witness exit IP, and a deliberate bypass negative control.
            </p>
          </div>
          <div className="row">
            <button className="btn btn-primary" disabled={running} onClick={handleRunLiveReport}>
              <Play size={15} /> {running ? "Running Live Verification..." : "Run Live Nym Verification Now"}
            </button>
            <button className="btn btn-danger" disabled={running} onClick={handleStandaloneBypassDrill}>
              <ShieldAlert size={15} /> Run Bypass Drill
            </button>
            <button className="btn" onClick={handleExportJson}>
              <Download size={15} /> Export JSON
            </button>
          </div>
        </div>

        {progress && <div className="callout callout-emerald">{progress}</div>}
        {error && <div className="callout callout-rose">{error}</div>}

        {liveReport && (
          <>
            <div className="stat-grid">
              <div className="stat-box">
                <div className="stat-label">Tunnel Setup Time (One-Time)</div>
                <div className="stat-value">
                  {liveReport.tunnelSetupMs !== null ? `${liveReport.tunnelSetupMs} ms` : "Already connected"}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Witness Direct IP vs Nym Exit IP</div>
                <div className="stat-value" style={{ fontSize: "0.86rem" }}>
                  {liveReport.witnessProof.directEcho.observedIp} → {liveReport.witnessProof.mixnetRpcReceipt.observedIp}
                </div>
                <div style={{ marginTop: 4 }}>
                  <span className={`badge ${liveReport.witnessProof.mixnetRpcReceipt.isRegisteredNymExit ? "badge-emerald" : "badge-amber"}`}>
                    {liveReport.witnessProof.mixnetRpcReceipt.isRegisteredNymExit ? "Verified Nym exit_ipr" : "Unverified exit"}
                  </span>
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">ipify.org Direct vs Mixnet</div>
                <div className="stat-value" style={{ fontSize: "0.86rem" }}>
                  {liveReport.ipifyEcho.directIp || "n/a"} → {liveReport.ipifyEcho.mixnetIp || "n/a"}
                </div>
              </div>
              <div className="stat-box">
                <div className="stat-label">Deliberate Bypass Drill</div>
                <div className="stat-value">
                  <span className={`badge ${liveReport.bypassDrill.blockedByGuard ? "badge-emerald" : "badge-rose"}`}>
                    {liveReport.bypassDrill.blockedByGuard ? "BLOCKED (0 Leaks)" : "FAILED"}
                  </span>
                </div>
              </div>
            </div>

            <h3 className="card-title" style={{ marginTop: 14, marginBottom: 8 }}>
              <Clock size={16} /> Live Latency Comparison (Setup, Cold First-Host, and Warm p50/p95 Separated)
            </h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>BSC Testnet Flow</th>
                    <th>Direct Baseline (Median)</th>
                    <th>Mixnet First / Cold</th>
                    <th>Mixnet Warm p50</th>
                    <th>Mixnet Warm p95</th>
                    <th>Mixnet Warm Range</th>
                    <th>Success</th>
                  </tr>
                </thead>
                <tbody>
                  {liveReport.latencyFlows.map((f) => (
                    <tr key={f.flow}>
                      <td className="mono">{f.flow}</td>
                      <td className="mono">{f.directMedianMs !== null ? `${f.directMedianMs} ms` : "n/a"}</td>
                      <td className="mono">{f.mixnetColdMs !== null ? `${f.mixnetColdMs} ms` : "err"}</td>
                      <td className="mono">
                        <strong>{f.mixnetWarmP50Ms !== null ? `${f.mixnetWarmP50Ms} ms` : "n/a"}</strong>
                      </td>
                      <td className="mono">{f.mixnetWarmP95Ms !== null ? `${f.mixnetWarmP95Ms} ms` : "n/a"}</td>
                      <td className="mono">
                        {f.mixnetWarmMinMs !== null ? `${f.mixnetWarmMinMs}-${f.mixnetWarmMaxMs} ms` : "n/a"}
                      </td>
                      <td className="mono">
                        {f.mixnetSuccessCount}/{f.mixnetAttemptCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {activeDrill && (
          <div className={`callout ${activeDrill.blockedByGuard ? "callout-emerald" : "callout-rose"}`} style={{ marginTop: 14 }}>
            <CheckCircle2 size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
            <strong>Part 3 — Bypass Prevention Negative Control:</strong> Attempted direct browser <code className="mono">fetch</code> to{" "}
            <code className="mono">{activeDrill.attemptedUrl}</code> →{" "}
            <strong>{activeDrill.blockedByGuard ? "BLOCKED" : "LEAKED"}</strong> ({activeDrill.errorMessage}). Enforced by both Runtime Leak Guard and HTTP <code className="mono">Content-Security-Policy connect-src</code>.
          </div>
        )}
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Part 1 — Live Outbound Flow Ledger ({ledger.length} events)</h3>
            <p className="card-subtitle">
              Every outbound call recorded this session, explicitly distinguishing clearnet bootstrap/baseline from Nym mixnet traffic and blocked bypasses.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Route</th>
                <th>Host</th>
                <th>Method</th>
                <th>Duration</th>
                <th>Status</th>
                <th>Purpose / Note</th>
              </tr>
            </thead>
            <tbody>
              {ledger.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No network events recorded yet. Connect the Nym tunnel or click &ldquo;Run Live Nym Verification Now&rdquo;.
                  </td>
                </tr>
              ) : (
                ledger.slice(0, 40).map((entry) => (
                  <tr key={entry.id}>
                    <td>
                      <span
                        className={`badge ${
                          entry.route === "mixnet"
                            ? "badge-emerald"
                            : entry.route === "blocked-bypass"
                              ? "badge-rose"
                              : "badge-amber"
                        }`}
                      >
                        {entry.route}
                      </span>
                    </td>
                    <td className="mono">{entry.host}</td>
                    <td className="mono">{entry.method}</td>
                    <td className="mono">{entry.durationMs} ms</td>
                    <td className="mono">{String(entry.status)}</td>
                    <td>
                      {entry.purpose}
                      {entry.note && <div className="muted" style={{ fontSize: "0.75rem" }}>{entry.note}</div>}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Verified Reference Snapshot (Pre-Recorded Live Box Benchmark)</h3>
            <p className="card-subtitle">
              Captured {VERIFIED_REFERENCE_SNAPSHOT.capturedAtMst} · {VERIFIED_REFERENCE_SNAPSHOT.environment}. Shown for reference alongside live browser runs above — never simulated.
            </p>
          </div>
          <span className="badge badge-muted">Reference Snapshot (Not Current Session)</span>
        </div>
        <div className="callout">
          <strong>Setup:</strong> {VERIFIED_REFERENCE_SNAPSHOT.tunnelSetupMs} ms ·{" "}
          <strong>Entry Gateway:</strong> <code className="mono">{VERIFIED_REFERENCE_SNAPSHOT.entryGateway}</code> ·{" "}
          <strong>Verified Exit IP:</strong> <code className="mono">{VERIFIED_REFERENCE_SNAPSHOT.exitIp}</code> (<code className="mono">exit_ipr: true</code>) ·{" "}
          <strong>Direct ipify:</strong> <code className="mono">{VERIFIED_REFERENCE_SNAPSHOT.directIpify}</code> ·{" "}
          <strong>2nd Operator Cold Call:</strong> {VERIFIED_REFERENCE_SNAPSHOT.secondOperatorColdMs} ms
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>BSC Testnet Flow (PublicNode)</th>
                <th>Direct Median (5 runs)</th>
                <th>Mixnet First</th>
                <th>Mixnet Warm Median</th>
                <th>Warm Range</th>
                <th>OK</th>
              </tr>
            </thead>
            <tbody>
              {VERIFIED_REFERENCE_SNAPSHOT.flows.map((f) => (
                <tr key={f.flow}>
                  <td className="mono">{f.flow}</td>
                  <td className="mono">{f.directMedianMs} ms</td>
                  <td className="mono">{f.mixnetColdMs} ms</td>
                  <td className="mono">{f.mixnetWarmP50Ms} ms</td>
                  <td className="mono">{f.mixnetWarmRangeMs} ms</td>
                  <td className="mono">{f.ok}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
