import type { Viewport } from "../../shared/types.js";
import { log } from "../util/logger.js";

/**
 * In-memory store of in-flight tweaks requests. The flow:
 *
 *   1. client sends request_tweaks  → put() with full payload
 *   2. server emits user_requested_tweaks channel event
 *   3. agent calls get_tweaks_request → get() returns payload; agent-facing
 *      tool marks it consumed (payload is dropped, mapping retained)
 *   4. agent calls submit_tweaks_panel → getMapping() returns sessionId
 *
 * Payload has a 10-minute TTL from creation. The sessionId mapping has a
 * 30-minute TTL so late panel submissions still land even if the agent
 * took a while.
 */

const PAYLOAD_TTL_MS = 10 * 60 * 1000;
const MAPPING_TTL_MS = 30 * 60 * 1000;

export interface TweaksPayload {
  sessionId: string;
  prompt: string;
  screenshotDataUrl: string;
  dom: string;
  viewport: Viewport;
  url: string;
  createdAt: number;
}

interface Entry {
  sessionId: string;
  payload: TweaksPayload | null;
  payloadTimer: NodeJS.Timeout | null;
  mappingTimer: NodeJS.Timeout;
}

class TweaksStore {
  private readonly entries = new Map<string, Entry>();

  put(requestId: string, payload: TweaksPayload): void {
    this.delete(requestId);
    const payloadTimer = setTimeout(() => {
      const e = this.entries.get(requestId);
      if (!e) return;
      e.payload = null;
      e.payloadTimer = null;
      log.debug("tweaks payload expired", { requestId });
    }, PAYLOAD_TTL_MS);
    const mappingTimer = setTimeout(() => {
      this.delete(requestId);
      log.debug("tweaks mapping expired", { requestId });
    }, MAPPING_TTL_MS);
    this.entries.set(requestId, {
      sessionId: payload.sessionId,
      payload,
      payloadTimer,
      mappingTimer,
    });
  }

  /**
   * Read the payload and mark it consumed. Subsequent calls return
   * `undefined` for the payload but the sessionId mapping stays live for
   * `submit_tweaks_panel`.
   */
  consumePayload(requestId: string): TweaksPayload | undefined {
    const e = this.entries.get(requestId);
    if (!e) return undefined;
    const payload = e.payload ?? undefined;
    if (e.payloadTimer) {
      clearTimeout(e.payloadTimer);
      e.payloadTimer = null;
    }
    e.payload = null;
    return payload;
  }

  getSessionId(requestId: string): string | undefined {
    return this.entries.get(requestId)?.sessionId;
  }

  delete(requestId: string): void {
    const e = this.entries.get(requestId);
    if (!e) return;
    if (e.payloadTimer) clearTimeout(e.payloadTimer);
    clearTimeout(e.mappingTimer);
    this.entries.delete(requestId);
  }

  deleteBySession(sessionId: string): void {
    for (const [id, e] of this.entries) {
      if (e.sessionId === sessionId) {
        if (e.payloadTimer) clearTimeout(e.payloadTimer);
        clearTimeout(e.mappingTimer);
        this.entries.delete(id);
      }
    }
  }

  /** Test-only: drop all entries and clear timers. */
  __reset(): void {
    for (const e of this.entries.values()) {
      if (e.payloadTimer) clearTimeout(e.payloadTimer);
      clearTimeout(e.mappingTimer);
    }
    this.entries.clear();
  }
}

export const tweaksStore = new TweaksStore();
