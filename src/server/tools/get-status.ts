import { z } from "zod";
import { listSessions } from "../session/registry.js";
import { hecklePort } from "../http/server.js";
import { isDockOwner } from "../http/status.js";

export const name = "get_status";
export const description =
  "Server status: HTTP/WS port, dock-owner flag, count of active sessions, and a one-line summary per session. dockOwner=false means another Claude Code session beat us to the heckle port; this MCP is running as a tools-only observer.";

export const inputSchema = z.object({}).strict();
export type Input = z.infer<typeof inputSchema>;

export async function handler(_args: Input): Promise<{
  hecklePort: number;
  scriptUrl: string;
  dockOwner: boolean;
  sessionCount: number;
  sessions: Array<{
    sessionId: string;
    url: string;
    queuedChanges: number;
  }>;
}> {
  const port = hecklePort();
  const all = listSessions();
  return {
    hecklePort: port,
    scriptUrl: `http://localhost:${port}/heckle.js`,
    dockOwner: isDockOwner(),
    sessionCount: all.length,
    sessions: all.map((s) => ({
      sessionId: s.id,
      url: s.url(),
      queuedChanges: s.queueSize(),
    })),
  };
}
