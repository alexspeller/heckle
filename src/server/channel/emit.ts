import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { ConfirmPayload, Viewport } from "../../shared/types.js";

/**
 * Emit a `user_confirmed_changes` channel event. Claude Code wraps this in a
 * `<channel source="heckle" ...>` tag and wakes the session.
 *
 * Meta keys must be letters/digits/underscores only — other characters are
 * silently dropped by the Channels runtime. We stick to snake_case.
 *
 * `content` must NOT contain embedded newlines per MCP stdio framing spec,
 * so we emit compact JSON (no indent).
 */
export async function emitConfirmedChanges(
  mcp: Server,
  payload: ConfirmPayload,
): Promise<void> {
  await mcp.notification({
    method: "notifications/claude/channel",
    params: {
      content: JSON.stringify(payload),
      meta: {
        session_id: payload.sessionId,
        target_url: payload.targetUrl,
        change_count: String(payload.changes.length),
        event_type: "user_confirmed_changes",
      },
    },
  });
}

export interface TweaksRequestEvent {
  sessionId: string;
  requestId: string;
  prompt: string;
  targetUrl: string;
  viewport: Viewport;
}

/**
 * Emit a `user_requested_tweaks` channel event. The agent is expected to
 * respond by calling the `get_tweaks_request` tool (for the full
 * screenshot + DOM) and then the `submit_tweaks_panel` tool to push a
 * panel back to the live page.
 *
 * The event carries only metadata; the screenshot and DOM are in the store
 * and fetched by tool call to avoid oversized notification payloads.
 */
export async function emitTweaksRequest(
  mcp: Server,
  payload: TweaksRequestEvent,
): Promise<void> {
  await mcp.notification({
    method: "notifications/claude/channel",
    params: {
      content: JSON.stringify(payload),
      meta: {
        event_type: "user_requested_tweaks",
        session_id: payload.sessionId,
        request_id: payload.requestId,
        target_url: payload.targetUrl,
      },
    },
  });
}

export interface ChatMessageEvent {
  sessionId: string;
  requestId: string;
  /** The user's just-sent message. */
  content: string;
  /** Recent turns of the conversation in this session, oldest first. */
  history: Array<{ role: "user" | "assistant"; content: string }>;
  targetUrl: string;
}

/**
 * Emit a `user_chat_message` channel event. The agent reads the message
 * + history from `content`, formulates a reply, and calls the
 * `submit_chat_reply` tool with the same `requestId` to push the answer
 * back to the dock.
 */
export async function emitChatMessage(
  mcp: Server,
  payload: ChatMessageEvent,
): Promise<void> {
  await mcp.notification({
    method: "notifications/claude/channel",
    params: {
      content: JSON.stringify({
        message: payload.content,
        history: payload.history,
        targetUrl: payload.targetUrl,
      }),
      meta: {
        event_type: "user_chat_message",
        session_id: payload.sessionId,
        request_id: payload.requestId,
        target_url: payload.targetUrl,
      },
    },
  });
}
