import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { CLIENT_BUNDLE } from "../generated/client-bundle.js";
import { log } from "../util/logger.js";

export interface HeckleHttpServer {
  port: number;
  /** True if THIS process is bound to the port (owns the dock). False if
   *  another heckle instance is already serving on this port; this MCP server
   *  runs as a passive tools-only client in that case. */
  bound: boolean;
  close(): Promise<void>;
}

export interface OnConnection {
  (ws: WebSocket, req: IncomingMessage): void;
}

export function hecklePort(): number {
  const raw = process.env["HECKLE_PORT"];
  if (!raw) return 9223;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n) || n <= 0) return 9223;
  return n;
}

/**
 * Address to bind the HTTP+WS server to. Defaults to 127.0.0.1 (loopback
 * only). Set to 0.0.0.0 if a Docker-bound reverse proxy needs to reach
 * the server via host.docker.internal — Docker resolves that to the host's
 * gateway IP, not the host's loopback, so a 127.0.0.1-bound server is
 * unreachable from a container.
 */
export function heckleBind(): string {
  return process.env["HECKLE_BIND"] ?? "127.0.0.1";
}

/**
 * Start the HTTP server that:
 *  - serves GET /heckle.js (the Vite-built client bundle)
 *  - serves GET /healthz (liveness)
 *  - upgrades GET /ws to a WebSocket session
 *
 * The server is bound to 127.0.0.1 only (no LAN exposure).
 */
export async function startHttpServer(
  onConnection: OnConnection,
): Promise<HeckleHttpServer> {
  const port = hecklePort();
  const bind = heckleBind();
  const http = createServer((req, res) => handleHttp(req, res));
  const wss = new WebSocketServer({ noServer: true });

  http.on("upgrade", (req, socket, head) => {
    const url = req.url ?? "";
    if (!url.startsWith("/ws")) {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      onConnection(ws, req);
    });
  });

  let bound = true;
  try {
    await new Promise<void>((resolve, reject) => {
      const onErr = (err: Error): void => reject(err);
      http.once("error", onErr);
      http.listen(port, bind, () => {
        http.off("error", onErr);
        log.info(`heckle http+ws listening on ${bind}:${port}`);
        resolve();
      });
    });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      // Another heckle instance is already serving the dock. This usually means
      // the user has multiple Claude Code sessions open with heckle
      // registered globally. We continue as a tools-only MCP server: the
      // first instance owns the dock + channel; this one's tools surface
      // (list_sessions, etc.) returns the OTHER instance's view as seen via
      // the in-page client. NOT actually shared — just degraded silently.
      // See README "Multiple Claude Code sessions" section.
      log.warn(
        `heckle port ${port} is already in use; running tools-only ` +
          "(another Claude Code session owns the dock). Set HECKLE_PORT in this " +
          "project's .mcp.json if you want a separate dock.",
      );
      bound = false;
    } else {
      throw err;
    }
  }

  return {
    port,
    bound,
    async close(): Promise<void> {
      if (!bound) return;
      wss.clients.forEach((c) => c.terminate());
      wss.close();
      await new Promise<void>((res) => http.close(() => res()));
    },
  };
}

function handleHttp(req: IncomingMessage, res: ServerResponse): void {
  const path = (req.url ?? "/").split("?")[0];
  // CORS: allow any origin to GET /heckle.js so the script tag works regardless
  // of how the dev server frames it. This is a loopback-only server, so cross-
  // origin loaders that can reach 127.0.0.1 are by definition on this machine.
  res.setHeader("Access-Control-Allow-Origin", "*");
  if (req.method === "OPTIONS") {
    res.writeHead(204).end();
    return;
  }
  if (req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "text/plain" }).end("405");
    return;
  }
  if (path === "/healthz") {
    res
      .writeHead(200, { "Content-Type": "application/json" })
      .end(JSON.stringify({ ok: true, name: "heckle" }));
    return;
  }
  if (path === "/heckle.js") {
    // no-store + must-revalidate + max-age=0: don't keep a copy in any
    // cache, and if anything middlebox-y caches it anyway, force a
    // revalidation. Service workers / Caddy / browser disk cache
    // have all been observed to occasionally serve a stale bundle without
    // these headers.
    res
      .writeHead(200, {
        "Content-Type": "application/javascript; charset=utf-8",
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        "Pragma": "no-cache",
      })
      .end(CLIENT_BUNDLE);
    return;
  }
  res.writeHead(404, { "Content-Type": "text/plain" }).end("404");
}
