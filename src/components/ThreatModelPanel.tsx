import { Shield, EyeOff, AlertTriangle } from "lucide-react";

export function ThreatModelPanel() {
  return (
    <div>
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <EyeOff size={18} /> Residual Correlation View: Direct vs Single-RPC Nym vs Nightpost
            </h2>
            <p className="card-subtitle">
              Why receiver-side operator isolation matters: Nym hides your IP, and Nightpost&apos;s per-wallet operator pinning prevents a single RPC provider from clustering your receiving addresses.
            </p>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Metadata Signal</th>
                <th>Direct Browser RPC</th>
                <th>Nym + Single RPC</th>
                <th>Nightpost (Nym + Split Operators)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Payee IP linked to watched address</td>
                <td><span className="badge badge-rose">Exposed</span></td>
                <td><span className="badge badge-emerald">Hidden by Nym</span></td>
                <td><span className="badge badge-emerald">Hidden by Nym</span></td>
              </tr>
              <tr>
                <td>Multi-wallet clustering by one RPC operator</td>
                <td><span className="badge badge-rose">All wallets linked to 1 IP</span></td>
                <td><span className="badge badge-amber">Same RPC sees all queried wallets</span></td>
                <td><span className="badge badge-emerald">Each wallet pinned to distinct operator</span></td>
              </tr>
              <tr>
                <td>Receipt lookup tied to payee IP</td>
                <td><span className="badge badge-rose">Exposed</span></td>
                <td><span className="badge badge-emerald">Hidden by Nym</span></td>
                <td><span className="badge badge-emerald">Hidden + isolated to wallet&apos;s operator</span></td>
              </tr>
              <tr>
                <td>Regular polling cadence fingerprint</td>
                <td><span className="badge badge-rose">Exposed</span></td>
                <td><span className="badge badge-amber">Still visible to RPC</span></td>
                <td><span className="badge badge-amber">Reduced by ±30% jitter (not eliminated)</span></td>
              </tr>
              <tr>
                <td>On-chain addresses, amounts &amp; tx graph</td>
                <td><span className="badge badge-amber">Public on BSC Testnet</span></td>
                <td><span className="badge badge-amber">Public on BSC Testnet</span></td>
                <td><span className="badge badge-amber">Public on BSC Testnet (out of scope)</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <h3 className="card-title" style={{ marginBottom: 12 }}>
          <Shield size={17} /> Honest Observer Threat Model
        </h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Observer</th>
                <th>Sees Without Nightpost</th>
                <th>Sees With Nightpost</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td><strong>BSC RPC Operator</strong></td>
                <td>Payee IP + every watched address + poll timing + request content</td>
                <td>Nym exit IP + only the single wallet pinned to that operator + poll timing + request content</td>
              </tr>
              <tr>
                <td><strong>Static Host (Netlify)</strong></td>
                <td>Page visit IP</td>
                <td>Page visit IP only; zero wallet addresses or RPC payloads (unless user explicitly runs Witness proof)</td>
              </tr>
              <tr>
                <td><strong>Nym Entry Gateway (wss :9001)</strong></td>
                <td>n/a</td>
                <td>Payee IP and that it uses Nym; never sees destination RPC hosts or payloads</td>
              </tr>
              <tr>
                <td><strong>Nym Exit IPR</strong></td>
                <td>n/a</td>
                <td>Destination RPC host &amp; port; HTTPS RPC body remains end-to-end TLS ciphertext from WASM</td>
              </tr>
              <tr>
                <td><strong>Nightpost Witness RPC (/api/witness)</strong></td>
                <td>n/a</td>
                <td>Arriving exit IP + proof request content. Optional verification tool only — not used for watching wallets</td>
              </tr>
              <tr>
                <td><strong>Chain Observers</strong></td>
                <td>All transactions, addresses, amounts</td>
                <td><strong>Identical — on-chain data remains 100% public on BSC Testnet</strong></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div className="callout callout-amber" style={{ marginTop: 14 }}>
          <AlertTriangle size={15} style={{ verticalAlign: "middle", marginRight: 6 }} />
          <strong>Explicit Privacy Boundaries:</strong> Nightpost provides <em>network-layer metadata privacy</em> via the Nym mixnet and RPC operator isolation. It does <strong>not</strong> provide on-chain address privacy or shielded balances. Timing correlation between an on-chain payment landing and the payee&apos;s next poll is softened by ±30% jitter but not eliminated. A global passive adversary is outside Nym&apos;s documented threat model. Watching &gt;4 wallets requires sharing BNB Chain Foundation as an organizational operator across its distinct dataseed hostnames.
        </div>
      </div>
    </div>
  );
}
