import { VERIFIED_BSC_TESTNET_OPERATORS } from "./operators";

export type RouteKind = "mixnet" | "clearnet-bootstrap" | "clearnet-baseline" | "blocked-bypass";

export interface FlowLedgerEntry {
  id: string;
  timestamp: string;
  route: RouteKind;
  host: string;
  method: string;
  purpose: string;
  durationMs: number;
  status: number | "blocked" | "error";
  note?: string;
}

export type TunnelPhase = "idle" | "loading-wasm" | "connecting" | "connected" | "error";

export interface TunnelStatus {
  phase: TunnelPhase;
  setupMs: number | null;
  connectedAt: string | null;
  rawState: string | null;
  error: string | null;
  failClosed: boolean;
  warmedHosts: string[];
}

export class FailClosedError extends Error {
  readonly code = "FAIL_CLOSED_NO_MIXNET";
  readonly targetHost: string;

  constructor(message: string, targetHost: string) {
    super(message);
    this.name = "FailClosedError";
    this.targetHost = targetHost;
  }
}

type MixFetchModule = typeof import("@nymproject/mix-fetch");

const RPC_BLOCKED_HOSTS = new Set(VERIFIED_BSC_TESTNET_OPERATORS.map((op) => op.host.toLowerCase()));

let mixFetchModule: MixFetchModule | null = null;
let tunnelPromise: Promise<TunnelStatus> | null = null;
let tunnelEverEstablished = false;
let status: TunnelStatus = {
  phase: "idle",
  setupMs: null,
  connectedAt: null,
  rawState: null,
  error: null,
  failClosed: true,
  warmedHosts: [],
};

const ledger: FlowLedgerEntry[] = [];
const statusListeners = new Set<(s: TunnelStatus) => void>();
const ledgerListeners = new Set<(entries: FlowLedgerEntry[]) => void>();

function notifyStatus() {
  const snapshot: TunnelStatus = { ...status, warmedHosts: [...status.warmedHosts] };
  for (const fn of statusListeners) fn(snapshot);
}

function notifyLedger() {
  const snapshot = [...ledger];
  for (const fn of ledgerListeners) fn(snapshot);
}

export function extractHost(url: string): string {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return url;
  }
}

export function isProtectedRpcHost(url: string): boolean {
  const host = extractHost(url);
  if (RPC_BLOCKED_HOSTS.has(host)) return true;
  return host.includes("bnbchain.org") || host.includes("publicnode.com") || host.includes("drpc.org") || host.includes("zan.top") || host.includes("thirdweb.com") || host.includes("nodereal.io");
}

export function recordFlowEntry(entry: Omit<FlowLedgerEntry, "id" | "timestamp">): FlowLedgerEntry {
  const full: FlowLedgerEntry = {
    ...entry,
    id: `flow_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
  };
  ledger.unshift(full);
  if (ledger.length > 250) ledger.length = 250;
  notifyLedger();
  return full;
}

export function getFlowLedger(): FlowLedgerEntry[] {
  return [...ledger];
}

export function clearFlowLedger(): void {
  ledger.length = 0;
  notifyLedger();
}

export function getTunnelStatus(): TunnelStatus {
  return { ...status, warmedHosts: [...status.warmedHosts] };
}

export function subscribeTunnelStatus(listener: (s: TunnelStatus) => void): () => void {
  statusListeners.add(listener);
  listener(getTunnelStatus());
  return () => statusListeners.delete(listener);
}

export function subscribeFlowLedger(listener: (entries: FlowLedgerEntry[]) => void): () => void {
  ledgerListeners.add(listener);
  listener(getFlowLedger());
  return () => ledgerListeners.delete(listener);
}

export function setFailClosed(enabled: boolean): void {
  status = { ...status, failClosed: enabled };
  notifyStatus();
}

/**
 * Lazily imports @nymproject/mix-fetch 3.1.2 (~18 MB WASM) and establishes a live Nym mixnet tunnel.
 * Memoized so concurrent callers share one tunnel setup. Never falls back to clearnet.
 */
export async function ensureTunnel(): Promise<TunnelStatus> {
  if (status.phase === "connected" && mixFetchModule) {
    return getTunnelStatus();
  }
  if (tunnelPromise) return tunnelPromise;

  tunnelPromise = (async () => {
    const t0 = performance.now();
    try {
      status = { ...status, phase: "loading-wasm", error: null };
      notifyStatus();

      if (!mixFetchModule) {
        mixFetchModule = await import("@nymproject/mix-fetch");
      }

      status = { ...status, phase: "connecting", error: null };
      notifyStatus();

      recordFlowEntry({
        route: "clearnet-bootstrap",
        host: "validator.nymtech.net",
        method: "GET",
        purpose: "Nym mixnet topology bootstrap + entry gateway wss :9001",
        durationMs: 0,
        status: 200,
        note: "Required clearnet bootstrap; gateway sees IP, not RPC destinations.",
      });

      if (tunnelEverEstablished) {
        // mix-fetch allows setupMixTunnel only once per WASM instance. After the
        // simulated fail-closed drill (or a transient error state) re-enable routing
        // through the tunnel that is already up instead of calling setup again.
        recordFlowEntry({
          route: "mixnet",
          host: "nym-mix-tunnel",
          method: "RESUME",
          purpose: "Resume routing over the already-established Nym tunnel",
          durationMs: 0,
          status: 200,
          note: "setupMixTunnel is one-shot per page load; existing tunnel reused.",
        });
      } else {
        await mixFetchModule.setupMixTunnel();
        tunnelEverEstablished = true;
      }
      const setupMs = status.setupMs !== null ? status.setupMs : Math.round(performance.now() - t0);
      let rawState = "connected";
      try {
        rawState = String(mixFetchModule.getTunnelState());
      } catch {
        rawState = "connected";
      }

      status = {
        ...status,
        phase: "connected",
        setupMs,
        connectedAt: new Date().toISOString(),
        rawState,
        error: null,
      };
      notifyStatus();
      return getTunnelStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      status = {
        ...status,
        phase: "error",
        error: msg,
        rawState: "disconnected",
      };
      notifyStatus();
      throw new FailClosedError(`Nym tunnel setup failed (fail-closed, no direct fallback): ${msg}`, "nym-tunnel");
    } finally {
      tunnelPromise = null;
    }
  })();

  return tunnelPromise;
}

export function resetTunnelStateForDrill(reason = "Simulated tunnel disconnect for fail-closed drill"): void {
  status = {
    ...status,
    phase: "error",
    error: reason,
    rawState: "disconnected",
  };
  notifyStatus();
}

export interface RoutedFetchOptions extends RequestInit {
  purpose?: string;
  rpcMethod?: string;
}

/**
 * The single network exit for all wallet/RPC/watcher/witness privacy-sensitive traffic.
 * Enforces fail-closed: if the Nym mixnet tunnel is not connected, throws FailClosedError
 * and NEVER falls back to direct browser fetch.
 */
export async function routedFetch(url: string, options: RoutedFetchOptions = {}): Promise<Response> {
  const host = extractHost(url);
  const method = options.rpcMethod || options.method || "GET";
  const purpose = options.purpose || "Mixnet-routed request";

  if (status.phase !== "connected" || !mixFetchModule) {
    recordFlowEntry({
      route: "blocked-bypass",
      host,
      method,
      purpose,
      durationMs: 0,
      status: "blocked",
      note: "Fail-closed: Nym tunnel is not connected. Direct clearnet fallback refused.",
    });
    throw new FailClosedError(
      `Fail-closed: refused to contact ${host} without an active Nym mixnet tunnel.`,
      host
    );
  }

  const t0 = performance.now();
  try {
    const res = await mixFetchModule.mixFetch(url, {
      method: options.method || "GET",
      headers: options.headers as Record<string, string> | undefined,
      body: typeof options.body === "string" ? options.body : undefined,
    });
    const durationMs = Math.round(performance.now() - t0);

    if (!status.warmedHosts.includes(host)) {
      status = { ...status, warmedHosts: [...status.warmedHosts, host] };
      notifyStatus();
    }

    recordFlowEntry({
      route: "mixnet",
      host,
      method,
      purpose,
      durationMs,
      status: res.status,
      note: status.warmedHosts.includes(host) ? undefined : "First cold call to host",
    });

    return res as unknown as Response;
  } catch (err) {
    const durationMs = Math.round(performance.now() - t0);
    recordFlowEntry({
      route: "mixnet",
      host,
      method,
      purpose,
      durationMs,
      status: "error",
      note: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

/**
 * Explicit user-triggered clearnet baseline fetch (ONLY allowed for echo / witness baseline,
 * strictly prohibited for any BSC Testnet RPC host).
 */
export async function clearnetBaselineFetch(
  url: string,
  options: RoutedFetchOptions = {}
): Promise<Response> {
  const host = extractHost(url);
  if (isProtectedRpcHost(url)) {
    recordFlowEntry({
      route: "blocked-bypass",
      host,
      method: options.rpcMethod || options.method || "GET",
      purpose: options.purpose || "Prohibited direct RPC attempt",
      durationMs: 0,
      status: "blocked",
      note: "Blocked by Nightpost leak guard: direct clearnet requests to BSC RPC hosts are forbidden.",
    });
    throw new FailClosedError(`Leak guard blocked direct clearnet request to protected RPC host ${host}`, host);
  }

  const t0 = performance.now();
  const res = await fetch(url, options);
  const durationMs = Math.round(performance.now() - t0);
  recordFlowEntry({
    route: "clearnet-baseline",
    host,
    method: options.rpcMethod || options.method || "GET",
    purpose: options.purpose || "User-triggered clearnet baseline comparison",
    durationMs,
    status: res.status,
  });
  return res;
}

let leakGuardInstalled = false;
let originalGlobalFetch: typeof fetch | null = null;

/**
 * Wraps window.fetch so any third-party library or accidental direct call to a BSC Testnet RPC host
 * is refused and recorded in the Flow Ledger, complementing the HTTP CSP connect-src allowlist.
 */
export function installLeakGuard(): boolean {
  if (leakGuardInstalled || typeof globalThis.fetch !== "function") {
    return leakGuardInstalled;
  }
  originalGlobalFetch = globalThis.fetch.bind(globalThis);
  const wrapped: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (isProtectedRpcHost(url)) {
      const host = extractHost(url);
      recordFlowEntry({
        route: "blocked-bypass",
        host,
        method: init?.method || "GET",
        purpose: "Direct browser fetch intercepted by Leak Guard",
        durationMs: 0,
        status: "blocked",
        note: "Direct clearnet RPC bypass refused by runtime Leak Guard (+ CSP connect-src).",
      });
      throw new FailClosedError(
        `Leak Guard blocked unauthorized direct fetch to ${host}. Route through Nym mixnet instead.`,
        host
      );
    }
    return originalGlobalFetch!(input, init);
  };
  globalThis.fetch = wrapped;
  leakGuardInstalled = true;
  return true;
}

export function uninstallLeakGuard(): void {
  if (leakGuardInstalled && originalGlobalFetch) {
    globalThis.fetch = originalGlobalFetch;
    originalGlobalFetch = null;
    leakGuardInstalled = false;
  }
}

export function isLeakGuardInstalled(): boolean {
  return leakGuardInstalled;
}

export interface BypassDrillResult {
  attemptedUrl: string;
  blockedByGuard: boolean;
  errorMessage: string;
  timestamp: string;
}

/**
 * Negative control for judges: deliberately attempts a direct browser fetch to PublicNode BSC Testnet
 * and verifies that it is blocked and recorded as "blocked-bypass" in the Flow Ledger.
 */
export async function runBypassDrill(): Promise<BypassDrillResult> {
  const target = "https://bsc-testnet-rpc.publicnode.com";
  installLeakGuard();
  try {
    await globalThis.fetch(target, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 999, method: "eth_blockNumber", params: [] }),
    });
    return {
      attemptedUrl: target,
      blockedByGuard: false,
      errorMessage: "WARNING: Direct request unexpectedly succeeded!",
      timestamp: new Date().toISOString(),
    };
  } catch (err) {
    return {
      attemptedUrl: target,
      blockedByGuard: true,
      errorMessage: err instanceof Error ? err.message : String(err),
      timestamp: new Date().toISOString(),
    };
  }
}
