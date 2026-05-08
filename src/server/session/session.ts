import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import type { WebSocket } from "ws";
import { ChangeQueue } from "./change-queue.js";
import {
  emitChatMessage,
  emitConfirmedChanges,
  emitTweaksRequest,
} from "../channel/emit.js";
import { tweaksStore } from "./tweaks-store.js";
import { chatStore } from "./chat-store.js";
import { newId } from "../util/ids.js";
import { log } from "../util/logger.js";
import {
  ToServerSchema,
  type FromServer,
} from "../../shared/protocol.js";
import type {
  Change,
  ConfirmPayload,
  TweaksPanel,
  Viewport,
} from "../../shared/types.js";

export interface SessionOptions {
  ws: WebSocket;
  mcp: Server;
  /** Origin reported in the Sec-WebSocket-Origin header — used to log/identify. */
  origin?: string;
}

interface HelloState {
  viewport: Viewport;
  userAgent: string;
  url: string;
}

/** 4 MB — caps the data URL we'll accept for a tweaks request screenshot. */
const MAX_SCREENSHOT_BYTES = 4 * 1024 * 1024;
/** 2 MB — caps the serialized DOM we'll accept for a tweaks request. */
const MAX_DOM_BYTES = 2 * 1024 * 1024;

/**
 * One session per WebSocket connection (i.e., per page that loaded our
 * script tag). Owns the ChangeQueue and the ws bridge to the dock UI.
 *
 * No CDP. The injected script captures everything in-page (selector
 * tracking, MutationObservers, computed-style polling) and sends discrete
 * `add_change` messages over the WS. Server is just a buffer + channel
 * emitter.
 */
export class Session {
  readonly id: string;
  private readonly mcp: Server;
  private readonly ws: WebSocket;
  private readonly queue = new ChangeQueue();
  private hello: HelloState | null = null;
  private editMode = false;
  private alive = true;
  private readonly startedAt = Date.now();
  private readonly origin: string | undefined;

  constructor(opts: SessionOptions) {
    this.id = newId();
    this.mcp = opts.mcp;
    this.ws = opts.ws;
    this.origin = opts.origin;

    this.ws.on("message", (data) => {
      void this.onUiMessage(data.toString("utf8"));
    });
    this.ws.on("close", () => {
      this.alive = false;
      tweaksStore.deleteBySession(this.id);
      log.info("ws closed", { sessionId: this.id });
    });
    this.ws.on("error", (err) => {
      log.warn("ws error", { sessionId: this.id, err: String(err) });
    });
  }

  isAlive(): boolean {
    return this.alive && this.ws.readyState === this.ws.OPEN;
  }

  url(): string {
    return this.hello?.url ?? "";
  }

  userAgent(): string {
    return this.hello?.userAgent ?? "";
  }

  originHeader(): string {
    return this.origin ?? "";
  }

  queueSize(): number {
    return this.queue.size();
  }

  editModeOn(): boolean {
    return this.editMode;
  }

  uptimeSeconds(): number {
    return Math.round((Date.now() - this.startedAt) / 1000);
  }

  snapshotChanges(): Change[] {
    return this.queue.snapshot();
  }

  async forceFlush(): Promise<number> {
    const n = this.queue.size();
    await this.confirm();
    return n;
  }

  /** Push a designed tweaks panel back to the live page. */
  pushTweaksPanel(panel: TweaksPanel): void {
    this.send({ t: "tweaks_panel", panel });
  }

  // --------------- UI <-> server messaging ---------------

  private async onUiMessage(raw: string): Promise<void> {
    let parsed;
    try {
      parsed = ToServerSchema.parse(JSON.parse(raw));
    } catch (err) {
      log.warn("malformed UI message", { err: String(err), raw });
      return;
    }
    switch (parsed.t) {
      case "hello":
        this.hello = {
          viewport: parsed.viewport,
          userAgent: parsed.userAgent,
          url: parsed.url ?? "",
        };
        await this.pushQueueSnapshot();
        await this.pushStatus();
        break;
      case "set_edit_mode":
        this.editMode = parsed.on;
        await this.pushStatus();
        break;
      case "select_element":
      case "deselect_element":
        // Pure client-side concept now. Server doesn't track selection.
        break;
      case "add_change":
        this.queue.add(parsed.change);
        await this.pushQueueSnapshot();
        break;
      case "remove_change":
        this.queue.remove(parsed.id);
        await this.pushQueueSnapshot();
        break;
      case "clear_changes":
        this.queue.clear();
        await this.pushQueueSnapshot();
        break;
      case "confirm":
        await this.confirm();
        break;
      case "ping":
        this.send({ t: "pong" });
        break;
      case "request_tweaks":
        await this.onRequestTweaks(parsed);
        break;
      case "cancel_tweaks":
        tweaksStore.delete(parsed.requestId);
        break;
      case "chat_message":
        await this.onChatMessage(parsed);
        break;
      case "cancel_chat":
        chatStore.delete(parsed.requestId);
        break;
    }
  }

  private async onChatMessage(parsed: {
    t: "chat_message";
    requestId: string;
    content: string;
    history: Array<{ role: "user" | "assistant"; content: string }>;
    screenshotDataUrl: string;
    viewport: Viewport;
    url: string;
  }): Promise<void> {
    if (parsed.screenshotDataUrl.length > MAX_SCREENSHOT_BYTES) {
      this.send({
        t: "chat_error",
        requestId: parsed.requestId,
        message: `Screenshot too large (>${MAX_SCREENSHOT_BYTES} bytes).`,
      });
      return;
    }
    chatStore.put(parsed.requestId, {
      sessionId: this.id,
      content: parsed.content,
      history: parsed.history,
      screenshotDataUrl: parsed.screenshotDataUrl,
      viewport: parsed.viewport,
      url: parsed.url,
      createdAt: Date.now(),
    });
    this.send({ t: "chat_pending", requestId: parsed.requestId });
    try {
      await emitChatMessage(this.mcp, {
        sessionId: this.id,
        requestId: parsed.requestId,
        content: parsed.content,
        history: parsed.history,
        targetUrl: parsed.url || this.hello?.url || "",
      });
    } catch (err) {
      log.error("emit chat failed", { err: String(err) });
      chatStore.delete(parsed.requestId);
      this.send({
        t: "chat_error",
        requestId: parsed.requestId,
        message: `Failed to send to the agent: ${String(err)}`,
      });
    }
  }

  /** Push a chat reply back to the live page (called by submit_chat_reply). */
  pushChatReply(requestId: string, content: string): void {
    this.send({ t: "chat_reply", requestId, content });
  }

  private async onRequestTweaks(parsed: {
    t: "request_tweaks";
    requestId: string;
    prompt?: string;
    screenshotDataUrl: string;
    dom: string;
    viewport: Viewport;
    url: string;
  }): Promise<void> {
    if (parsed.screenshotDataUrl.length > MAX_SCREENSHOT_BYTES) {
      this.send({
        t: "tweaks_error",
        requestId: parsed.requestId,
        message: `Screenshot too large (>${MAX_SCREENSHOT_BYTES} bytes).`,
      });
      return;
    }
    if (parsed.dom.length > MAX_DOM_BYTES) {
      this.send({
        t: "tweaks_error",
        requestId: parsed.requestId,
        message: `DOM too large (>${MAX_DOM_BYTES} bytes).`,
      });
      return;
    }
    tweaksStore.put(parsed.requestId, {
      sessionId: this.id,
      prompt: parsed.prompt ?? "",
      screenshotDataUrl: parsed.screenshotDataUrl,
      dom: parsed.dom,
      viewport: parsed.viewport,
      url: parsed.url,
      createdAt: Date.now(),
    });
    this.send({ t: "tweaks_pending", requestId: parsed.requestId });
    try {
      await emitTweaksRequest(this.mcp, {
        sessionId: this.id,
        requestId: parsed.requestId,
        prompt: parsed.prompt ?? "",
        targetUrl: parsed.url,
        viewport: parsed.viewport,
      });
    } catch (err) {
      log.error("emit tweaks failed", { err: String(err) });
      tweaksStore.delete(parsed.requestId);
      this.send({
        t: "tweaks_error",
        requestId: parsed.requestId,
        message: `Failed to ask the agent: ${String(err)}`,
      });
    }
  }

  private send(msg: FromServer): void {
    if (!this.isAlive()) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch (err) {
      log.debug("ws send failed", { err: String(err) });
    }
  }

  private async pushQueueSnapshot(): Promise<void> {
    this.send({ t: "queue_snapshot", changes: this.queue.snapshot() });
  }

  private async pushStatus(): Promise<void> {
    this.send({ t: "status", editMode: this.editMode });
  }

  private async confirm(): Promise<void> {
    const changes = this.queue.snapshot();
    if (changes.length === 0) {
      this.send({ t: "confirmed", emitted: 0 });
      return;
    }
    const payload: ConfirmPayload = {
      version: 1,
      sessionId: this.id,
      targetUrl: this.hello?.url ?? "",
      viewport: this.hello?.viewport ?? {
        width: 0,
        height: 0,
        devicePixelRatio: 1,
      },
      userAgent: this.hello?.userAgent ?? "",
      timestamp: new Date().toISOString(),
      changes,
    };
    try {
      await emitConfirmedChanges(this.mcp, payload);
    } catch (err) {
      log.error("channel emit failed", { err: String(err) });
      this.send({
        t: "error",
        message: `Failed to send: ${String(err)}`,
      });
      return;
    }
    this.queue.clear();
    await this.pushQueueSnapshot();
    this.send({ t: "confirmed", emitted: changes.length });
  }

  close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    this.alive = false;
    tweaksStore.deleteBySession(this.id);
  }
}
