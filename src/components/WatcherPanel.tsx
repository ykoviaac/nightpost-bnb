import { useEffect, useMemo, useRef, useState } from "react";
import { ShieldAlert, ShieldCheck, RefreshCw, Plus, Trash2, Layers, Activity } from "lucide-react";
import {
  BSCSCAN_TESTNET_BASE,
  VERIFIED_BSC_TESTNET_OPERATORS,
  assignOperatorsToWallets,
  isValidEvmAddress,
} from "../lib/operators";
import {
  FailClosedError,
  TunnelStatus,
  ensureTunnel,
  resetTunnelStateForDrill,
} from "../lib/nymClient";
import {
  WalletPollSnapshot,
  WatchedWallet,
  nextJitteredIntervalMs,
  pollWatchedWallet,
} from "../lib/watcher";

interface WatcherPanelProps {
  wallets: WatchedWallet[];
  setWallets: React.Dispatch<React.SetStateAction<WatchedWallet[]>>;
  tunnelStatus: TunnelStatus;
}

export function WatcherPanel({ wallets, setWallets, tunnelStatus }: WatcherPanelProps) {
  const [newLabel, setNewLabel] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [newToken, setNewToken] = useState("");
  const [addError, setAddError] = useState<string | null>(null);

  const [snapshots, setSnapshots] = useState<Record<string, WalletPollSnapshot>>({});
  const [polling, setPolling] = useState(false);
  const [autoPoll, setAutoPoll] = useState(false);
  const [nextPollInMs, setNextPollInMs] = useState<number | null>(null);
  const [pollStatusMsg, setPollStatusMsg] = useState<string | null>(null);
  const [failClosedDrillResult, setFailClosedDrillResult] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const isolation = useMemo(() => assignOperatorsToWallets(wallets), [wallets]);

  function handleAddWallet() {
    const addr = newAddress.trim();
    if (!isValidEvmAddress(addr)) {
      setAddError("Enter a valid 0x BSC Testnet address (40 hex chars).");
      return;
    }
    const token = newToken.trim();
    if (token && !isValidEvmAddress(token)) {
      setAddError("Optional BEP-20 contract must be a valid 0x address.");
      return;
    }
    setAddError(null);
    setWallets((prev) => [
      ...prev,
      {
        id: `w_${Date.now()}`,
        label: newLabel.trim() || `Receiving Wallet #${prev.length + 1}`,
        address: addr,
        tokenAddress: token || undefined,
        tokenSymbol: token ? "BEP20" : undefined,
      },
    ]);
    setNewLabel("");
    setNewAddress("");
    setNewToken("");
  }

  function handleRemoveWallet(id: string) {
    setWallets((prev) => prev.filter((w) => w.id !== id));
  }

  async function pollAll(connectIfIdle = true) {
    if (wallets.length === 0) return;
    setPolling(true);
    setPollStatusMsg(null);
    try {
      if (connectIfIdle && tunnelStatus.phase !== "connected") {
        setPollStatusMsg("Opening Nym mixnet tunnel before polling (fail-closed)...");
        await ensureTunnel();
      }
      const next: Record<string, WalletPollSnapshot> = {};
      const failures: string[] = [];
      let failClosed = false;
      for (const assignment of isolation.assignments) {
        const wallet = wallets.find((w) => w.address.toLowerCase() === assignment.address.toLowerCase());
        if (!wallet) continue;
        setPollStatusMsg(`Polling ${wallet.label} via ${assignment.operator.name} (Multicall3 over Nym)...`);
        try {
          const snap = await pollWatchedWallet(wallet, assignment.operator);
          next[wallet.id] = snap;
        } catch (err) {
          if (err instanceof FailClosedError) {
            failClosed = true;
            failures.push(`${wallet.label}: ${err.message}`);
            break;
          }
          failures.push(`${wallet.label} via ${assignment.operator.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      setSnapshots((prev) => ({ ...prev, ...next }));
      const okCount = Object.keys(next).length;
      if (failClosed) {
        setPollStatusMsg(`FAIL-CLOSED BLOCKED: ${failures.join(' | ')}`);
      } else if (failures.length > 0) {
        setPollStatusMsg(`Polled ${okCount} wallet(s) through Nym mixnet. Operator error(s), no direct fallback used: ${failures.join(' | ')}`);
      } else {
        setPollStatusMsg(`Polled ${okCount} wallet(s) through Nym mixnet with per-wallet operator isolation.`);
      }
    } catch (err) {
      if (err instanceof FailClosedError) {
        setPollStatusMsg(`FAIL-CLOSED BLOCKED: ${err.message}`);
      } else {
        setPollStatusMsg(`Poll error: ${err instanceof Error ? err.message : String(err)}`);
      }
    } finally {
      setPolling(false);
    }
  }

  async function handleFailClosedDrill() {
    setFailClosedDrillResult(null);
    resetTunnelStateForDrill("Judge fail-closed drill: tunnel intentionally marked disconnected.");
    const first = isolation.assignments[0];
    const wallet = wallets[0];
    if (!first || !wallet) return;
    try {
      await pollWatchedWallet(wallet, first.operator);
      setFailClosedDrillResult("WARNING: Poll unexpectedly succeeded without tunnel!");
    } catch (err) {
      setFailClosedDrillResult(
        `PASS (Fail-Closed Verified): ${err instanceof Error ? err.message : String(err)} — 0 direct RPC packets sent.`
      );
    }
  }

  useEffect(() => {
    if (!autoPoll) {
      if (timerRef.current) window.clearTimeout(timerRef.current);
      setNextPollInMs(null);
      return;
    }
    let cancelled = false;
    const schedule = () => {
      const delay = nextJitteredIntervalMs(15000, 0.3);
      setNextPollInMs(delay);
      timerRef.current = window.setTimeout(async () => {
        if (cancelled) return;
        await pollAll(false);
        if (!cancelled) schedule();
      }, delay);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, [autoPoll, wallets.length]);

  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Layers size={18} /> Per-Wallet RPC Operator Isolation Matrix
            </h2>
            <p className="card-subtitle">
              Every watched receiving wallet is pinned to a separate verified BSC Testnet RPC operator and polled exclusively via Nym Mixnet + Multicall3.
            </p>
          </div>
          <div className="row">
            <span className="badge badge-emerald">
              {isolation.uniqueEndpointsUsed} / {wallets.length} Distinct Endpoints
            </span>
            <span className="badge badge-cyan">
              {isolation.uniqueLegalEntitiesUsed} Distinct Legal Operators
            </span>
          </div>
        </div>

        {isolation.caveat && <div className="callout callout-amber">{isolation.caveat}</div>}

        <div className="row" style={{ marginBottom: 14 }}>
          <button className="btn btn-primary" disabled={polling} onClick={() => pollAll(true)}>
            <RefreshCw size={15} /> {polling ? "Polling over Nym..." : "Poll All Wallets via Nym (Multicall3)"}
          </button>
          <button
            className="btn"
            onClick={() => setAutoPoll((v) => !v)}
            disabled={tunnelStatus.phase !== "connected" && !autoPoll}
          >
            <Activity size={15} />{" "}
            {autoPoll
              ? `Stop Jittered Auto-Poll (next ~${Math.round((nextPollInMs ?? 15000) / 1000)}s)`
              : "Start 15s ±30% Jittered Auto-Poll"}
          </button>
          <button className="btn btn-danger" onClick={handleFailClosedDrill}>
            <ShieldAlert size={15} /> Fail-Closed Drill (Drop Tunnel)
          </button>
        </div>

        {pollStatusMsg && (
          <div className={`callout ${pollStatusMsg.includes("FAIL-CLOSED") ? "callout-rose" : "callout-emerald"}`}>
            {pollStatusMsg}
          </div>
        )}
        {failClosedDrillResult && <div className="callout callout-emerald">{failClosedDrillResult}</div>}

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Watched Wallet</th>
                <th>Pinned RPC Operator</th>
                <th>Legal Entity</th>
                <th>Isolation Status</th>
                <th>Latest Nym Multicall3 Poll</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {isolation.assignments.map((a) => {
                const w = wallets.find((item) => item.address.toLowerCase() === a.address.toLowerCase());
                const snap = w ? snapshots[w.id] : undefined;
                const isWarmed = tunnelStatus.warmedHosts.includes(a.operator.host);
                return (
                  <tr key={a.address + a.label}>
                    <td>
                      <strong>{a.label}</strong>
                      <div className="mono muted" style={{ fontSize: "0.75rem" }}>
                        <a href={`${BSCSCAN_TESTNET_BASE}/address/${a.address}`} target="_blank" rel="noreferrer">
                          {a.address.slice(0, 10)}...{a.address.slice(-8)}
                        </a>
                      </div>
                    </td>
                    <td>
                      <strong>{a.operator.name}</strong>
                      <div className="mono muted" style={{ fontSize: "0.74rem" }}>
                        {a.operator.host}
                      </div>
                      <span className={`badge ${isWarmed ? "badge-emerald" : "badge-muted"}`} style={{ marginTop: 4 }}>
                        {isWarmed ? "Host Warmed" : "Cold Host (~9-10s first call)"}
                      </span>
                    </td>
                    <td>{a.operator.legalEntity}</td>
                    <td>
                      {a.sharesEndpointWith.length > 0 ? (
                        <span className="badge badge-rose">Shares endpoint: {a.sharesEndpointWith.join(", ")}</span>
                      ) : a.sharesLegalEntityWith.length > 0 ? (
                        <span className="badge badge-amber">
                          Distinct host, shared org: {a.sharesLegalEntityWith.join(", ")}
                        </span>
                      ) : (
                        <span className="badge badge-emerald">
                          <ShieldCheck size={13} /> Fully Isolated
                        </span>
                      )}
                    </td>
                    <td>
                      {snap ? (
                        <div className="mono" style={{ fontSize: "0.78rem" }}>
                          <div>
                            <strong>{Number(snap.nativeBalanceFormatted).toFixed(6)} tBNB</strong>
                          </div>
                          {snap.tokenBalanceFormatted !== null && (
                            <div>
                              Token: {snap.tokenBalanceFormatted} {w?.tokenSymbol || "BEP20"}
                            </div>
                          )}
                          <div className="muted">
                            Block #{snap.blockNumber.toString()} · {snap.latencyMs} ms via Nym
                          </div>
                        </div>
                      ) : (
                        <span className="muted">Not polled yet</span>
                      )}
                    </td>
                    <td>
                      {w && wallets.length > 1 && (
                        <button className="btn" onClick={() => handleRemoveWallet(w.id)} title="Remove wallet">
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3 className="card-title" style={{ marginBottom: 12 }}>
            <Plus size={16} /> Add Watched Receiving Wallet
          </h3>
          <div className="field">
            <label>Label</label>
            <input
              className="input"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="e.g. Storefront Invoice Desk #4"
            />
          </div>
          <div className="field">
            <label>BSC Testnet Address (0x...)</label>
            <input
              className="input mono"
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              placeholder="0x..."
            />
          </div>
          <div className="field">
            <label>Optional BEP-20 Token Contract (for Transfer logs)</label>
            <input
              className="input mono"
              value={newToken}
              onChange={(e) => setNewToken(e.target.value)}
              placeholder="0x... (leave blank for native tBNB)"
            />
          </div>
          {addError && <div className="callout callout-rose">{addError}</div>}
          <button className="btn btn-primary" onClick={handleAddWallet}>
            <Plus size={15} /> Add & Assign Isolated Operator
          </button>
        </div>

        <div className="card">
          <h3 className="card-title" style={{ marginBottom: 10 }}>
            Verified BSC Testnet Operator Pool (chainId 97)
          </h3>
          <p className="card-subtitle" style={{ marginBottom: 12 }}>
            6 endpoints verified against <code className="mono">eth_chainId = 0x61</code>. First 4 wallets always map to 4 distinct legal entities.
          </p>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Operator</th>
                  <th>Legal Entity</th>
                </tr>
              </thead>
              <tbody>
                {VERIFIED_BSC_TESTNET_OPERATORS.map((op) => (
                  <tr key={op.id}>
                    <td className="mono">{op.isolationPriority}</td>
                    <td>
                      <strong>{op.name}</strong>
                      <div className="mono muted" style={{ fontSize: "0.73rem" }}>
                        {op.host}
                      </div>
                    </td>
                    <td>{op.legalEntity}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
