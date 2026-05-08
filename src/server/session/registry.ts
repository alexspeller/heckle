import { Session } from "./session.js";
import { log } from "../util/logger.js";

/**
 * Module-scoped session registry. Each WebSocket connection produces a
 * Session; tools query this registry.
 */
const sessions = new Map<string, Session>();

export function registerSession(session: Session): void {
  sessions.set(session.id, session);
  log.debug("session registered", { sessionId: session.id });
}

export function unregisterSession(sessionId: string): void {
  sessions.delete(sessionId);
  log.debug("session unregistered", { sessionId });
}

export function getSession(sessionId: string): Session | undefined {
  return sessions.get(sessionId);
}

export function listSessions(): Session[] {
  return [...sessions.values()];
}

export function gc(): void {
  for (const [id, s] of sessions) {
    if (!s.isAlive()) {
      sessions.delete(id);
    }
  }
}

export function closeAll(): void {
  for (const s of sessions.values()) {
    try {
      s.close();
    } catch (err) {
      log.warn("close failed", { err: String(err) });
    }
  }
  sessions.clear();
}
