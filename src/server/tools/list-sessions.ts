import { z } from "zod";
import { listSessions } from "../session/registry.js";
import { hecklePort } from "../http/server.js";

export const name = "list_sessions";
export const description =
  "List active browser sessions. A session is created when a page loads the heckle.js script and connects via WebSocket. Returns the session id, the URL the page reported in its hello, edit-mode flag, queued change count, and uptime.";

export const inputSchema = z.object({}).strict();
export type Input = z.infer<typeof inputSchema>;

export async function handler(_args: Input): Promise<{
  hecklePort: number;
  sessions: Array<{
    sessionId: string;
    url: string;
    userAgent: string;
    editMode: boolean;
    queuedChanges: number;
    uptimeSeconds: number;
    alive: boolean;
  }>;
}> {
  return {
    hecklePort: hecklePort(),
    sessions: listSessions().map((s) => ({
      sessionId: s.id,
      url: s.url(),
      userAgent: s.userAgent(),
      editMode: s.editModeOn(),
      queuedChanges: s.queueSize(),
      uptimeSeconds: s.uptimeSeconds(),
      alive: s.isAlive(),
    })),
  };
}
