import { useState } from "react";
import { Radio, Globe, Zap, Layers, CheckCircle2, AlertCircle } from "lucide-react";
import {
  MegaFuelCheckResult,
  MixDnsResolutionResult,
  MixWebSocketProbeResult,
  OpBnbWatchResult,
  checkMegaFuelSponsorableOverNym,
  pollOpBnbWalletOverNym,
  probeRpcWebSocketOverNym,
  resolveHostOverMixDns,
} from "../lib/nymStack";

const DEFAULT_DEMO_ADDR = "0x000000000000000000000000000000000000dEaD";

export function BnbStackPanel() {
  const [address, setAddress] = useState(DEFAULT_DEMO_ADDR);
  const [dnsHost, setDnsHost] = useState("bsc-testnet-rpc.publicnode.com");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [opbnb, setOpbnb] = useState<OpBnbWatchResult | null>(null);
  const [megafuel, setMegafuel] = useState<MegaFuelCheckResult | null>(null);
  const [dnsRes, setDnsRes] = useState<MixDnsResolutionResult | null>(null);
  const [wsRes, setWsRes] = useState<MixWebSocketProbeResult | null>(null);

  async function runOpBnb() {
    setBusy("opbnb");
    setError(null);
    try {
      setOpbnb(await pollOpBnbWalletOverNym(address));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function runMegaFuel() {
    setBusy("megafuel");
    setError(null);
    try {
      setMegafuel(
        await checkMegaFuelSponsorableOverNym({
          from: "0x0000000000000000000000000000000000000001",
          to: address,
        })
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function runMixDns() {
    setBusy("dns");
    setError(null);
    try {
      setDnsRes(await resolveHostOverMixDns(dnsHost));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  async function runMixWs() {
    setBusy("ws");
    setError(null);
    try {
      setWsRes(await probeRpcWebSocketOverNym());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="panel">
      <div className="panel-header">
        <div>
          <h2>BNB Stack &amp; Full Nym Transport Suite</h2>
          <p className="muted">
            Live verification across opBNB Testnet (chainId 5611), BNB MegaFuel Paymaster,{" "}
            <code>@nymproject/mix-dns</code>, and <code>@nymproject/mix-websocket</code> — all routed
            exclusively through the Nym mixnet.
          </p>
        </div>
      </div>

      {error && (
        <div className="callout callout-rose" style={{ marginBottom: 16 }}>
          <AlertCircle size={16} /> <span>{error}</span>
        </div>
      )}

      <div className="grid-2" style={{ gap: 16 }}>
        <div className="card">
          <h3>
            <Layers size={16} /> opBNB Testnet Watcher (chainId 5611)
          </h3>
          <p className="muted">
            Queries <code>opbnb-testnet-rpc.publicnode.com</code> over <code>mix-fetch</code> for head
            block and tBNB balance without clearnet RPC leaks.
          </p>
          <input
            className="input"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="0x..."
            aria-label="opBNB watched address"
          />
          <button className="btn btn-primary" disabled={busy !== null} onClick={runOpBnb} style={{ marginTop: 10 }}>
            {busy === "opbnb" ? "Polling opBNB over Nym..." : "Watch opBNB over Nym"}
          </button>
          {opbnb && (
            <div className="callout callout-emerald" style={{ marginTop: 12 }}>
              <CheckCircle2 size={15} />
              <div>
                <strong>{opbnb.operatorName}</strong> · chainId <code>{opbnb.chainIdHex}</code> · block{" "}
                <code>#{opbnb.blockNumber.toString()}</code> · balance{" "}
                <code>{opbnb.nativeBalanceFormatted} tBNB</code> ({opbnb.latencyMs} ms)
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <h3>
            <Zap size={16} /> BNB MegaFuel Paymaster (<code>pm_isSponsorable</code>)
          </h3>
          <p className="muted">
            Checks gas-sponsorship eligibility on <code>bsc-megafuel-testnet.nodereal.io</code> over Nym so
            the paymaster never sees your IP.
          </p>
          <button className="btn btn-primary" disabled={busy !== null} onClick={runMegaFuel} style={{ marginTop: 10 }}>
            {busy === "megafuel" ? "Checking MegaFuel over Nym..." : "Probe MegaFuel over Nym"}
          </button>
          {megafuel && (
            <div className="callout callout-emerald" style={{ marginTop: 12 }}>
              <CheckCircle2 size={15} />
              <div>
                <code>pm_isSponsorable</code> responded: <strong>{String(megafuel.sponsorable)}</strong> (
                {megafuel.latencyMs} ms)
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <h3>
            <Globe size={16} /> Nym Mix-DNS (<code>@nymproject/mix-dns</code>)
          </h3>
          <p className="muted">
            Resolves RPC hostnames through the Nym mixnet so DNS lookups never leak to your local ISP
            resolver.
          </p>
          <input
            className="input"
            value={dnsHost}
            onChange={(e) => setDnsHost(e.target.value)}
            placeholder="bsc-testnet-rpc.publicnode.com"
            aria-label="Hostname to resolve via Mix-DNS"
          />
          <button className="btn btn-primary" disabled={busy !== null} onClick={runMixDns} style={{ marginTop: 10 }}>
            {busy === "dns" ? "Resolving over Mix-DNS..." : "Resolve Host via Mix-DNS"}
          </button>
          {dnsRes && (
            <div className="callout callout-emerald" style={{ marginTop: 12 }}>
              <CheckCircle2 size={15} />
              <div>
                <code>{dnsRes.hostname}</code> → <code>{dnsRes.resolvedIp}</code> ({dnsRes.latencyMs} ms)
              </div>
            </div>
          )}
        </div>

        <div className="card">
          <h3>
            <Radio size={16} /> Nym Mix-WebSocket (<code>@nymproject/mix-websocket</code>)
          </h3>
          <p className="muted">
            Opens a real WSS JSON-RPC channel to <code>wss://bsc-testnet-rpc.publicnode.com</code> inside
            the Nym mixnet and fetches the live BSC Testnet head.
          </p>
          <button className="btn btn-primary" disabled={busy !== null} onClick={runMixWs} style={{ marginTop: 10 }}>
            {busy === "ws" ? "Probing WSS over Nym..." : "Probe BSC WSS via MixWebSocket"}
          </button>
          {wsRes && (
            <div className="callout callout-emerald" style={{ marginTop: 12 }}>
              <CheckCircle2 size={15} />
              <div>
                Live WSS head: <code>{wsRes.blockNumberHex}</code> (#{wsRes.blockNumber}) in{" "}
                {wsRes.latencyMs} ms
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
