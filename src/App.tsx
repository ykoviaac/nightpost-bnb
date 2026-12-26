import { useEffect, useState } from "react";
import { Shield, QrCode, Layers, Server, FileCheck2, EyeOff, PlugZap, Lock, Radio } from "lucide-react";
import {
  FlowLedgerEntry,
  TunnelStatus,
  ensureTunnel,
  isLeakGuardInstalled,
  subscribeFlowLedger,
  subscribeTunnelStatus,
} from "./lib/nymClient";
import { PaymentRequestPayload, decodePaymentRequest } from "./lib/paymentLink";
import { WatchedWallet } from "./lib/watcher";
import { LiveRoutingReport, LiveWitnessProofResult } from "./lib/witnessClient";
import { RequestPayPanel } from "./components/RequestPayPanel";
import { WatcherPanel } from "./components/WatcherPanel";
import { WitnessPanel } from "./components/WitnessPanel";
import { ReportPanel } from "./components/ReportPanel";
import { ThreatModelPanel } from "./components/ThreatModelPanel";
import { BnbStackPanel } from "./components/BnbStackPanel";

type TabId = "request" | "watch" | "stack" | "witness" | "report" | "threat";

// Public BSC Testnet system/burn addresses for zero-config judge inspection (no personal addresses or keys)
const DEFAULT_PUBLIC_DEMO_WALLETS: WatchedWallet[] = [
  {
    id: "demo-1",
    label: "Demo Desk A (Burn Address)",
    address: "0x000000000000000000000000000000000000dEaD",
  },
  {
    id: "demo-2",
    label: "Demo Desk B (Multicall3 Contract)",
    address: "0xcA11bde05977b3631167028862bE2a173976CA11",
  },
  {
    id: "demo-3",
    label: "Demo Desk C (Zero Address)",
    address: "0x0000000000000000000000000000000000000000",
  },
];

export function App() {
  const [activeTab, setActiveTab] = useState<TabId>("request");
  const [tunnelStatus, setTunnelStatus] = useState<TunnelStatus>({
    phase: "idle",
    setupMs: null,
    connectedAt: null,
    rawState: null,
    error: null,
    failClosed: true,
    warmedHosts: [],
  });
  const [ledger, setLedger] = useState<FlowLedgerEntry[]>([]);
  const [wallets, setWallets] = useState<WatchedWallet[]>(DEFAULT_PUBLIC_DEMO_WALLETS);
  const [initialPayRequest, setInitialPayRequest] = useState<PaymentRequestPayload | null>(null);
  const [witnessProof, setWitnessProof] = useState<LiveWitnessProofResult | null>(null);
  const [liveReport, setLiveReport] = useState<LiveRoutingReport | null>(null);
  const [connecting, setConnecting] = useState(false);

  useEffect(() => {
    const unsubStatus = subscribeTunnelStatus(setTunnelStatus);
    const unsubLedger = subscribeFlowLedger(setLedger);

    const params = new URLSearchParams(window.location.search);
    const encodedPay = params.get("pay");
    if (encodedPay) {
      try {
        setInitialPayRequest(decodePaymentRequest(encodedPay));
        setActiveTab("request");
      } catch {
        // ignore invalid query param
      }
    }

    return () => {
      unsubStatus();
      unsubLedger();
    };
  }, []);

  async function handleConnectTunnel() {
    setConnecting(true);
    try {
      await ensureTunnel();
    } catch {
      // status already updated with error
    } finally {
      setConnecting(false);
    }
  }

  function handleAddToWatcher(
    address: string,
    label: string,
    tokenAddress?: string,
    tokenSymbol?: string
  ) {
    setWallets((prev) => {
      if (prev.some((w) => w.address.toLowerCase() === address.toLowerCase())) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `w_${Date.now()}`,
          label,
          address,
          tokenAddress,
          tokenSymbol,
        },
      ];
    });
    setActiveTab("watch");
  }

  const tunnelBadge =
    tunnelStatus.phase === "connected" ? (
      <span className="badge badge-emerald">
        Nym Tunnel Connected ({tunnelStatus.setupMs ?? 0} ms)
      </span>
    ) : tunnelStatus.phase === "loading-wasm" ? (
      <span className="badge badge-amber">Lazy-loading mix-fetch WASM (~18 MB)...</span>
    ) : tunnelStatus.phase === "connecting" ? (
      <span className="badge badge-amber">Connecting to Nym Entry Gateway (:9001)...</span>
    ) : tunnelStatus.phase === "error" ? (
      <span className="badge badge-rose">Tunnel Down (Fail-Closed Active)</span>
    ) : (
      <span className="badge badge-muted">Tunnel Idle (Lazy-Loaded on Demand)</span>
    );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-icon">
            <Shield size={20} />
          </div>
          <div>
            <h1>Nightpost</h1>
            <p>Private BNB Chain Receiving Desk · Live Nym Mixnet + Per-Wallet RPC Isolation</p>
          </div>
        </div>

        <div className="tunnel-controls">
          {tunnelBadge}
          <span className="badge badge-cyan">
            <Lock size={12} /> Fail-Closed: ON
          </span>
          <span className={`badge ${isLeakGuardInstalled() ? "badge-emerald" : "badge-amber"}`}>
            Leak Guard: {isLeakGuardInstalled() ? "ACTIVE" : "OFF"}
          </span>
          <button
            className="btn btn-primary"
            disabled={connecting || tunnelStatus.phase === "connected"}
            onClick={handleConnectTunnel}
          >
            <PlugZap size={15} />
            {tunnelStatus.phase === "connected"
              ? "Nym Active"
              : connecting
                ? "Connecting..."
                : "Connect Nym Tunnel"}
          </button>
        </div>
      </header>

      <nav className="nav-tabs" aria-label="Nightpost views">
        <button
          className={`tab-btn ${activeTab === "request" ? "active" : ""}`}
          onClick={() => setActiveTab("request")}
        >
          <QrCode size={15} /> Payment Request &amp; Pay
        </button>
        <button
          className={`tab-btn ${activeTab === "watch" ? "active" : ""}`}
          onClick={() => setActiveTab("watch")}
        >
          <Layers size={15} /> Private Watcher &amp; Isolation ({wallets.length})
        </button>
        <button
          className={`tab-btn ${activeTab === "stack" ? "active" : ""}`}
          onClick={() => setActiveTab("stack")}
        >
          <Radio size={15} /> BNB Stack &amp; Nym
        </button>
        <button
          className={`tab-btn ${activeTab === "witness" ? "active" : ""}`}
          onClick={() => setActiveTab("witness")}
        >
          <Server size={15} /> Live Witness RPC Proof
        </button>
        <button
          className={`tab-btn ${activeTab === "report" ? "active" : ""}`}
          onClick={() => setActiveTab("report")}
        >
          <FileCheck2 size={15} /> Routing Report ({ledger.length})
        </button>
        <button
          className={`tab-btn ${activeTab === "threat" ? "active" : ""}`}
          onClick={() => setActiveTab("threat")}
        >
          <EyeOff size={15} /> Threat Model
        </button>
      </nav>

      <main>
        {activeTab === "request" && (
          <RequestPayPanel
            initialPayRequest={initialPayRequest}
            onAddToWatcher={handleAddToWatcher}
          />
        )}
        {activeTab === "watch" && (
          <WatcherPanel
            wallets={wallets}
            setWallets={setWallets}
            tunnelStatus={tunnelStatus}
          />
        )}
        {activeTab === "witness" && (
          <WitnessPanel
            proof={witnessProof}
            onProofCaptured={(res) => setWitnessProof(res)}
          />
        )}
        {activeTab === "report" && (
          <ReportPanel
            ledger={ledger}
            liveReport={liveReport}
            onReportGenerated={(rep) => {
              setLiveReport(rep);
              setWitnessProof(rep.witnessProof);
            }}
          />
        )}
        {activeTab === "stack" && <BnbStackPanel />}
        {activeTab === "threat" && <ThreatModelPanel />}
      </main>

      <footer className="footer">
        <div>
          Nightpost · BNB Privacy Hackathon (Nym Track) · BSC Testnet (chainId 97) · <code className="mono">@nymproject/mix-fetch@3.1.2</code>
        </div>
        <div>
          Zero simulated mixnet · Zero private keys stored · Honest network-layer privacy only
        </div>
      </footer>
    </div>
  );
}
