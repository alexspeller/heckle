/**
 * End-to-end tweaks flow: drive the server over stdio + a real Chromium
 * WebSocket connection, prove that request_tweaks emits a channel event,
 * that get_tweaks_request returns image+text content blocks, that
 * submit_tweaks_panel pushes a panel that the client applies, and that
 * confirm carries tweak_applied entries with their patches.
 */
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
} from "vitest";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { chromium, type Browser, type Page } from "playwright";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SERVER_BIN = resolve(__dirname, "../../dist/server/index.js");
const PORT = 9230;

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number;
  result?: unknown;
  error?: { code: number; message: string };
}
interface JsonRpcNotification {
  jsonrpc: "2.0";
  method: string;
  params?: unknown;
}

class McpClient {
  private proc: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private pending = new Map<number, (r: JsonRpcResponse) => void>();
  readonly notifications: JsonRpcNotification[] = [];
  private channelWaiters: Array<(n: JsonRpcNotification) => void> = [];
  private buffer = "";

  constructor() {
    this.proc = spawn("node", [SERVER_BIN], {
      env: { ...process.env, HECKLE_PORT: String(PORT) },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      let idx: number;
      while ((idx = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, idx);
        this.buffer = this.buffer.slice(idx + 1);
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line) as JsonRpcResponse | JsonRpcNotification;
          if ("id" in msg) {
            const cb = this.pending.get(msg.id);
            if (cb) {
              this.pending.delete(msg.id);
              cb(msg);
            }
          } else if ("method" in msg) {
            this.notifications.push(msg);
            if (msg.method === "notifications/claude/channel") {
              for (const cb of this.channelWaiters) cb(msg);
              this.channelWaiters = [];
            }
          }
        } catch (err) {
          // eslint-disable-next-line no-console
          console.error("MCP parse error:", line, err);
        }
      }
    });
    this.proc.stderr.on("data", () => {
      // discard
    });
  }

  async call(method: string, params?: unknown): Promise<unknown> {
    const id = this.nextId++;
    const p = new Promise<JsonRpcResponse>((res) => {
      this.pending.set(id, res);
    });
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const r = await p;
    if (r.error) throw new Error(`MCP error: ${r.error.message}`);
    return r.result;
  }
  send(method: string, params?: unknown): void {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }
  waitForChannel(
    predicate: (n: JsonRpcNotification) => boolean,
    timeoutMs: number,
  ): Promise<JsonRpcNotification> {
    return new Promise((resolveCb, rejectCb) => {
      const existing = this.notifications.find(
        (n) => n.method === "notifications/claude/channel" && predicate(n),
      );
      if (existing) return resolveCb(existing);
      const t = setTimeout(() => rejectCb(new Error("no channel in time")), timeoutMs);
      const waiter = (n: JsonRpcNotification): void => {
        if (!predicate(n)) {
          this.channelWaiters.push(waiter);
          return;
        }
        clearTimeout(t);
        resolveCb(n);
      };
      this.channelWaiters.push(waiter);
    });
  }
  async close(): Promise<void> {
    this.proc.kill("SIGTERM");
    await new Promise((res) => this.proc.once("exit", res));
  }
}

let mcp: McpClient;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  mcp = new McpClient();
  await mcp.call("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "tweaks-e2e", version: "0" },
  });
  mcp.send("notifications/initialized");
  await new Promise((r) => setTimeout(r, 200));
  browser = await chromium.launch({ headless: true });
}, 60_000);

afterAll(async () => {
  await page?.close();
  await browser?.close();
  await mcp?.close();
});

describe("tweaks round-trip", () => {
  it("request → get_tweaks_request → submit_tweaks_panel → adjust → confirm", async () => {
    page = await browser.newPage();
    const scriptUrl = `http://localhost:${PORT}/heckle.js`;
    const html = `<!doctype html>
<html><head><title>tweaks</title>
  <style>.hero { padding: 20px; background: #eee; color: #111; }</style>
</head><body>
  <h1 class="hero" data-testid="hero">Hello</h1>
  <script src="${scriptUrl}" defer></script>
</body></html>`;
    await page.setContent(html, { waitUntil: "load" });
    await page.waitForFunction(
      () => (window as { __heckleLoaded?: boolean }).__heckleLoaded === true,
      { timeout: 10_000 },
    );

    // Use our own WebSocket to drive the flow — we can't reach the dock
    // inside the closed shadow root.
    await page.evaluate(async (port) => {
      const ws = new WebSocket(`ws://localhost:${port}/ws`);
      await new Promise<void>((r) => ws.addEventListener("open", () => r()));
      const inbox: unknown[] = [];
      const w = window as unknown as {
        __testWs: WebSocket;
        __testInbox: unknown[];
      };
      w.__testWs = ws;
      w.__testInbox = inbox;
      ws.addEventListener("message", (ev) => {
        try {
          inbox.push(JSON.parse(ev.data as string));
        } catch {
          // ignore
        }
      });
      ws.send(
        JSON.stringify({
          t: "hello",
          viewport: { width: 800, height: 600, devicePixelRatio: 1 },
          userAgent: navigator.userAgent,
          url: window.location.href,
        }),
      );
      ws.send(
        JSON.stringify({
          t: "request_tweaks",
          requestId: "req-1",
          prompt: "more editorial",
          screenshotDataUrl:
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYGD4DwABBAEAlr3p3QAAAABJRU5ErkJggg==",
          dom: "<html><body><h1>Hi</h1></body></html>",
          viewport: { width: 800, height: 600, devicePixelRatio: 1 },
          url: window.location.href,
        }),
      );
    }, PORT);

    const requestChannel = await mcp.waitForChannel(
      (n) =>
        (n.params as { meta?: { event_type?: string } })?.meta?.event_type ===
        "user_requested_tweaks",
      10_000,
    );
    const meta = (requestChannel.params as { meta: Record<string, string> })
      .meta;
    expect(meta.request_id).toBe("req-1");

    // Fetch the stored request as the agent would.
    const getRes = (await mcp.call("tools/call", {
      name: "get_tweaks_request",
      arguments: { requestId: "req-1" },
    })) as {
      content: Array<
        | { type: "image"; mimeType: string; data: string }
        | { type: "text"; text: string }
      >;
    };
    const blocks = getRes.content;
    expect(blocks.some((b) => b.type === "image")).toBe(true);
    // The tool returns [rubric?, image, json]: rubric (when tweaks.md exists)
    // is first, the JSON metadata is always last.
    const textBlocks = blocks.filter(
      (b): b is { type: "text"; text: string } => b.type === "text",
    );
    const text = textBlocks[textBlocks.length - 1]!;
    const textBody = JSON.parse(text.text) as {
      prompt: string;
      dom: string;
      viewport: { width: number };
    };
    expect(textBody.prompt).toBe("more editorial");
    expect(textBody.dom).toContain("<h1>");

    // Agent designs and submits a panel.
    const panel = {
      id: "req-1",
      prompt: "more editorial",
      rationale: "Lean into serifs and generous whitespace.",
      controls: [
        {
          id: "density",
          label: "Density",
          type: "stops" as const,
          defaultStopId: "cozy",
          stops: [
            {
              id: "compact",
              label: "Compact",
              patches: [
                { selector: ".hero", property: "padding", value: "8px" },
              ],
            },
            {
              id: "cozy",
              label: "Cozy",
              patches: [
                { selector: ".hero", property: "padding", value: "20px" },
              ],
            },
            {
              id: "spacious",
              label: "Spacious",
              patches: [
                { selector: ".hero", property: "padding", value: "40px" },
              ],
            },
          ],
        },
        {
          id: "mood",
          label: "Mood",
          type: "stops" as const,
          defaultStopId: "neutral",
          stops: [
            {
              id: "neutral",
              label: "Neutral",
              patches: [
                { selector: ".hero", property: "font-family", value: "sans-serif" },
              ],
            },
            {
              id: "editorial",
              label: "Editorial",
              patches: [
                { selector: ".hero", property: "font-family", value: "Georgia, serif" },
                { selector: ".hero", property: "letter-spacing", value: "0.01em" },
              ],
            },
          ],
        },
      ],
    };
    await mcp.call("tools/call", {
      name: "submit_tweaks_panel",
      arguments: { requestId: "req-1", panel },
    });

    // Our local WS should receive the panel. Drive the rest of the flow
    // from there: send add_change for the non-default selection, then
    // confirm.
    await page.evaluate(async () => {
      const w = window as unknown as {
        __testWs: WebSocket;
        __testInbox: Array<{ t?: string; panel?: { id?: string } }>;
      };
      const ws = w.__testWs;
      const inbox = w.__testInbox;
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (
          inbox.some(
            (m) => m.t === "tweaks_panel" && m.panel?.id === "req-1",
          )
        ) {
          break;
        }
        await new Promise((r) => setTimeout(r, 25));
      }
      if (
        !inbox.some(
          (m) => m.t === "tweaks_panel" && m.panel?.id === "req-1",
        )
      ) {
        throw new Error("no panel");
      }

      // Simulate the user picking "editorial" on the mood control.
      ws.send(
        JSON.stringify({
          t: "add_change",
          change: {
            id: "tweak:req-1:mood",
            kind: "tweak_applied",
            createdAt: new Date().toISOString(),
            panelId: "req-1",
            controlId: "mood",
            controlLabel: "Mood",
            controlType: "stops",
            value: "editorial",
            patches: [
              {
                selector: ".hero",
                property: "font-family",
                value: "Georgia, serif",
              },
              {
                selector: ".hero",
                property: "letter-spacing",
                value: "0.01em",
              },
            ],
          },
        }),
      );

      ws.send(JSON.stringify({ t: "confirm" }));
      await new Promise((r) => setTimeout(r, 200));
    });

    const confirmChannel = await mcp.waitForChannel(
      (n) =>
        (n.params as { meta?: { event_type?: string } })?.meta?.event_type ===
        "user_confirmed_changes",
      10_000,
    );
    const payload = JSON.parse(
      (confirmChannel.params as { content: string }).content,
    ) as {
      changes: Array<{
        kind: string;
        controlId?: string;
        patches?: Array<{ property: string; value: string }>;
      }>;
    };
    const tweakRow = payload.changes.find((c) => c.kind === "tweak_applied");
    expect(tweakRow).toBeDefined();
    expect(tweakRow?.controlId).toBe("mood");
    expect(tweakRow?.patches?.map((p) => p.property)).toEqual([
      "font-family",
      "letter-spacing",
    ]);
  }, 60_000);
});
