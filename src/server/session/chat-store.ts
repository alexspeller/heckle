import type { Viewport } from "../../shared/types.js";
import { log } from "../util/logger.js";
import { flush, loadFromDisk, scheduleSave } from "./chat-cache-fs.js";

/**
 * In-flight chat requests. FIFO-evicting cache keyed by requestId.
 *
 * Why not time-based TTL: a user can send a chat message, walk away,
 * come back hours or days later, and reasonably expect the agent's
 * eventual reply (or their own re-reading of the screenshot) to still
 * work. A 30-min timer would silently drop everything they care about.
 *
 * Instead: keep the last N entries (insertion order). When a fresh
 * `put` would push us over the cap, evict the oldest. The cache is
 * a strict superset of what's "in-flight" right now: an entry stays
 * resident until it's either explicitly deleted (on reply, cancel, or
 * session close) OR pushed out by N newer requests piling up.
 *
 * Two soft tiers, both FIFO:
 *  - MAX_PAYLOAD_ENTRIES (smaller): how many entries keep their full
 *    heavy payload (screenshotDataUrl, history, dom-equivalents).
 *    Older entries lose their payload but keep the sessionId mapping.
 *  - MAX_ENTRIES (larger): total entries we hold. Anything older drops
 *    entirely.
 *
 * Picking MAX_PAYLOAD_ENTRIES at 25 keeps roughly 25 × ~3 MB ≈ 75 MB
 * of in-process screenshot data even in the pathological "user fired
 * off 25 questions and left for the day" case. MAX_ENTRIES at 200 is
 * cheap (sessionId + a few strings each).
 */

const MAX_PAYLOAD_ENTRIES = 25;
const MAX_ENTRIES = 200;

export interface ChatPayload {
  sessionId: string;
  content: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  screenshotDataUrl: string;
  viewport: Viewport;
  url: string;
  createdAt: number;
}

interface Entry {
  sessionId: string;
  payload: ChatPayload | null;
}

class ChatStore {
  /** Insertion-ordered (Map preserves it). Oldest first. */
  private readonly entries = new Map<string, Entry>();
  private persistEnabled = false;

  /**
   * Restore from disk. Call once on MCP boot, before any put/delete.
   * Idempotent — re-load wipes current state and re-installs from disk.
   */
  async loadFromDisk(): Promise<void> {
    this.entries.clear();
    const restored = await loadFromDisk();
    for (const e of restored) {
      this.entries.set(e.requestId, {
        sessionId: e.sessionId,
        payload: e.payload,
      });
    }
    this.enforceCaps();
    this.persistEnabled = true;
  }

  /** Block disk writes (used in tests). */
  __setPersistEnabled(on: boolean): void {
    this.persistEnabled = on;
  }

  put(requestId: string, payload: ChatPayload): void {
    // If the requestId already exists, drop it first so re-insertion
    // moves it to the end (most recent).
    this.entries.delete(requestId);
    this.entries.set(requestId, { sessionId: payload.sessionId, payload });
    this.enforceCaps();
    this.scheduleFlush();
  }

  /**
   * Read the payload and mark it consumed. Subsequent calls return
   * `undefined` for the payload; the sessionId mapping stays live for
   * `submit_chat_reply`.
   */
  consumePayload(requestId: string): ChatPayload | undefined {
    const e = this.entries.get(requestId);
    if (!e) return undefined;
    const payload = e.payload ?? undefined;
    e.payload = null;
    return payload;
  }

  getSessionId(requestId: string): string | undefined {
    return this.entries.get(requestId)?.sessionId;
  }

  delete(requestId: string): void {
    if (this.entries.delete(requestId)) {
      this.scheduleFlush();
    }
  }

  deleteBySession(sessionId: string): void {
    let changed = false;
    for (const [id, e] of this.entries) {
      if (e.sessionId === sessionId) {
        this.entries.delete(id);
        changed = true;
      }
    }
    if (changed) this.scheduleFlush();
  }

  size(): number {
    return this.entries.size;
  }

  /** Flush any pending disk write. Call before MCP shutdown. */
  async flushPending(): Promise<void> {
    await flush();
  }

  private scheduleFlush(): void {
    if (!this.persistEnabled) return;
    scheduleSave(() =>
      [...this.entries].map(([requestId, e]) => ({
        requestId,
        sessionId: e.sessionId,
        payload: e.payload,
      })),
    );
  }

  /**
   * Walk insertion order, oldest first. Drop entries past MAX_ENTRIES.
   * For entries in [MAX_PAYLOAD_ENTRIES, MAX_ENTRIES), keep the mapping
   * but drop the heavy payload — replies can still be routed, but the
   * agent can't re-fetch the screenshot.
   *
   * Single pass, position-based (not state-based): the i-th oldest
   * gets the i-th oldest's treatment regardless of whether previous
   * `enforceCaps` calls already pruned some payloads.
   */
  private enforceCaps(): void {
    const total = this.entries.size;
    if (total <= MAX_PAYLOAD_ENTRIES) return; // common case, nothing to do

    const dropFullBefore = total - MAX_ENTRIES;
    const dropPayloadBefore = total - MAX_PAYLOAD_ENTRIES;

    let i = 0;
    for (const [id, entry] of this.entries) {
      if (i >= dropPayloadBefore) break; // we're past the eviction zone
      if (i < dropFullBefore) {
        this.entries.delete(id);
        log.debug("chat entry evicted (over MAX_ENTRIES)", { id });
      } else if (entry.payload) {
        entry.payload = null;
        log.debug("chat payload evicted (over MAX_PAYLOAD_ENTRIES)", { id });
      }
      // If entry.payload is already null, do nothing — but DO advance i so
      // the next oldest still gets evaluated.
      i += 1;
    }
  }

  __reset(): void {
    this.entries.clear();
  }
}

export const chatStore = new ChatStore();
