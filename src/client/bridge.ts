import type { FromServer, ToServer } from "../shared/protocol.js";

type FromServerHandler = (msg: FromServer) => void;
type ConnState = "connecting" | "open" | "closed";

declare global {
  interface Window {
    __heckleLoaded?: boolean;
    __heckleUnload?: () => void;
  }
}

interface BridgeOpts {
  url: string;
  onMessage: FromServerHandler;
  onState?: (s: ConnState) => void;
}

interface Bridge {
  send(msg: ToServer): void;
  close(): void;
  state(): ConnState;
}

const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 10_000;

/**
 * Open a WebSocket to the MCP server and reconnect with backoff if it
 * drops. Messages sent while disconnected are dropped (UI feedback should
 * keep the queue locally if needed; for v1 the server is authoritative
 * for sessions, so loss-on-disconnect is acceptable).
 */
export function openBridge(opts: BridgeOpts): Bridge {
  let ws: WebSocket | null = null;
  let state: ConnState = "connecting";
  let closed = false;
  let attempt = 0;

  const setState = (s: ConnState): void => {
    state = s;
    opts.onState?.(s);
  };

  const connect = (): void => {
    if (closed) return;
    setState("connecting");
    const sock = new WebSocket(opts.url);
    ws = sock;

    sock.addEventListener("open", () => {
      attempt = 0;
      setState("open");
    });

    sock.addEventListener("message", (ev) => {
      try {
        const parsed = JSON.parse(ev.data) as FromServer;
        opts.onMessage(parsed);
      } catch (err) {
        console.error("[heckle] bad server message", err);
      }
    });

    sock.addEventListener("close", () => {
      ws = null;
      setState("closed");
      if (closed) return;
      const wait = Math.min(
        RECONNECT_MAX_MS,
        RECONNECT_BASE_MS * 2 ** Math.min(attempt, 5),
      );
      attempt += 1;
      setTimeout(connect, wait);
    });

    sock.addEventListener("error", () => {
      // Will trigger close; reconnect from there.
    });
  };

  connect();

  return {
    send(msg: ToServer): void {
      if (!ws || state !== "open") return;
      try {
        ws.send(JSON.stringify(msg));
      } catch (err) {
        console.error("[heckle] send failed", err);
      }
    },
    close(): void {
      closed = true;
      try {
        ws?.close();
      } catch {
        // ignore
      }
      ws = null;
    },
    state(): ConnState {
      return state;
    },
  };
}

/**
 * Resolve the WebSocket URL from the script's own src.
 *
 * Examples:
 *   http://localhost:9223/heckle.js     -> ws://localhost:9223/ws
 *   https://localhost:5000/__heckle/heckle.js  -> wss://localhost:5000/__heckle/ws
 *
 * Falls back to ws://localhost:9223/ws if currentScript isn't available.
 */
export function deriveWsUrl(): string {
  const scriptEl = (document.currentScript as HTMLScriptElement | null) ??
    findOurScript();
  const raw = scriptEl?.src;
  if (raw) {
    try {
      const u = new URL(raw, window.location.href);
      const proto = u.protocol === "https:" ? "wss:" : "ws:";
      // Replace trailing /heckle.js with /ws.
      const path = u.pathname.replace(/\/heckle\.js$/, "/ws");
      return `${proto}//${u.host}${path}${u.search}`;
    } catch (err) {
      console.warn("[heckle] failed to derive WS URL from script src", err);
    }
  }
  return "ws://localhost:9223/ws";
}

function findOurScript(): HTMLScriptElement | null {
  for (const s of document.scripts) {
    if (s.src && s.src.includes("/heckle.js")) return s;
  }
  return null;
}
