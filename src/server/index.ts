#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer } from "./mcp.js";
import { startHttpServer, type HeckleHttpServer } from "./http/server.js";
import { setHttpStatus } from "./http/status.js";
import { Session } from "./session/session.js";
import {
  closeAll,
  registerSession,
  unregisterSession,
} from "./session/registry.js";
import { chatStore } from "./session/chat-store.js";
import { log } from "./util/logger.js";

async function main(): Promise<void> {
  const mcp = buildServer();

  try {
    await chatStore.loadFromDisk();
  } catch (err) {
    log.warn("chat cache load failed", { err: String(err) });
  }

  let http: HeckleHttpServer | null = null;
  try {
    http = await startHttpServer((ws, req) => {
      const session = new Session({
        ws,
        mcp,
        origin: req.headers.origin ?? undefined,
      });
      registerSession(session);
      ws.on("close", () => {
        unregisterSession(session.id);
      });
    });
  } catch (err) {
    log.error("failed to start http+ws server", { err: String(err) });
    process.exit(1);
  }
  setHttpStatus({ bound: http.bound, port: http.port });

  const transport = new StdioServerTransport();

  const shutdown = async (signal: string): Promise<void> => {
    log.info("shutdown", { signal });
    try {
      await chatStore.flushPending();
    } catch (err) {
      log.warn("chat cache flush threw", { err: String(err) });
    }
    try {
      closeAll();
    } catch (err) {
      log.warn("closeAll threw", { err: String(err) });
    }
    try {
      await http?.close();
    } catch {
      // ignore
    }
    try {
      await mcp.close();
    } catch {
      // ignore
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await mcp.connect(transport);
  log.info("heckle MCP server ready", {
    httpPort: http.port,
    dockOwner: http.bound,
  });
}

main().catch((err) => {
  log.error("fatal", { err: String(err), stack: (err as Error).stack });
  process.exit(1);
});
