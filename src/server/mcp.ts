import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { zodToJsonSchema } from "zod-to-json-schema";
import { z } from "zod";

import * as listSessionsTool from "./tools/list-sessions.js";
import * as getStatusTool from "./tools/get-status.js";
import * as getChangeQueueTool from "./tools/get-change-queue.js";
import * as sendChangesNowTool from "./tools/send-changes-now.js";
import * as getTweaksRequestTool from "./tools/get-tweaks-request.js";
import * as submitTweaksPanelTool from "./tools/submit-tweaks-panel.js";
import * as submitChatReplyTool from "./tools/submit-chat-reply.js";
import * as getChatMessageTool from "./tools/get-chat-message.js";
import { log } from "./util/logger.js";

export const INSTRUCTIONS = `heckle is a dev tool: a floating dock appears in the user's
dev page; the user clicks elements, leaves notes, edits CSS in DevTools, then
clicks "Send to Claude". A channel event arrives as
<channel source="heckle" event_type="user_confirmed_changes"> with
JSON describing the edits.

============================================================================
INSTALLATION (run when user says "add the bf snippet" / "set up heckle"
or similar in a project that doesn't have it yet)
============================================================================

The integration is two pieces: a <script> tag in the project's dev HTML, and
optionally a reverse-proxy route if the dev URL is HTTPS.

Step 1: figure out the dev URL.
  - Check the project for: vite.config.*, next.config.*, Caddyfile*,
    docker-compose.yml, package.json scripts, README. Note the protocol
    (http/https), host (usually localhost), and port.
  - If unclear, ASK the user.

Step 2: add the script tag to the dev HTML.

  (A) HTTP dev (e.g. http://localhost:3000) — direct script URL works:

      <script src="http://localhost:9223/heckle.js" defer></script>

  (B) HTTPS dev (e.g. https://localhost:5000) — mixed-content blocks the
      direct URL. Add a reverse-proxy route in the project's existing proxy
      (Caddy, nginx, etc.) so /__heckle/* forwards to localhost:9223, then:

      <script src="/__heckle/heckle.js" defer></script>

      The script derives its WebSocket URL from its own src, so this becomes
      wss://<host>/__heckle/ws automatically.

      Caddyfile snippet:
        handle_path /__heckle/* {
            reverse_proxy localhost:9223
        }
      If the proxy runs in Docker, use host.docker.internal:9223 instead and
      set env.HECKLE_BIND="0.0.0.0" in the project's .mcp.json (the MCP server
      defaults to 127.0.0.1 which a Docker container can't reach via
      host.docker.internal).

Step 3: gate the script tag to dev only. Common patterns:
  - Rails ERB:    <% if Rails.env.development? %><script ...></script><% end %>
  - Vite/React:   if (import.meta.env.DEV) { /* inject script */ }
  - Next.js:      {process.env.NODE_ENV === "development" && <script ... />}
  - Plain HTML:   user picks; suggest a template variable they already use
                  for dev-only assets.

Step 4: CSP. If the project has a Content-Security-Policy in dev, ensure:
  - script-src allows 'self' (for the same-origin /__heckle path) or the literal
    http://localhost:9223 origin (for the direct URL form).
  - connect-src allows ws: (or wss:) so the WebSocket can open.

Step 5: tell the user to launch Claude Code with the dev-channels flag from
their project dir (the project's .mcp.json must register heckle):
  claude --dangerously-load-development-channels server:heckle

Step 6: have the user reload the page; they should see the dock bottom-right.

After the install, save the discovered dev URL to CLAUDE.md / memory so
future sessions don't have to re-derive it.

============================================================================
HANDLING CHANGE EVENTS (when the channel fires)
============================================================================
- Map selectors back to source files under the project.
- Each change has selector + xpath; many also include outerHtml or before/after
  text. Use these to locate the right source file & code.
- Produce a todo list (one item per change) before editing any source.
- LIMITATION (css_property_change): values are computed-style deltas. A single
  source-level CSS rule edit may produce many cascade-derived property changes
  (e.g. changing 'color' also bumps every property defaulting to currentColor).
  Treat them as a group: identify the root property the user likely edited, and
  ignore obvious cascade derivatives unless the user's note suggests otherwise.
- Changes are already user-reviewed. Act on them; do not re-confirm before editing.
- tweak_applied entries (from a tweaks panel) carry an authoritative patches[]
  array. Map those patches back to source — typically a tokens/theme file or
  the component whose selectors they target. Respect the user's chosen value;
  don't second-guess which control they adjusted.
- There is no reply channel; respond in the terminal session as normal.

============================================================================
HANDLING TWEAKS REQUESTS (event_type="user_requested_tweaks")
============================================================================
The dock also has an "Ask for tweaks" flow: the user describes a direction
(optionally) and asks you to design interactive design controls for their
live page. When that channel event fires:

1. Call get_tweaks_request(requestId=<id> from event meta) IMMEDIATELY.
   Single-shot. Its response delivers (a) the project's tweaks design
   rubric — read it as authoritative guidance for HOW to design the panel,
   (b) a full-page PNG screenshot, and (c) a JSON text block with the
   user's prompt, url, viewport, and serialized DOM.
2. Design the panel per the rubric. Respect the user's prompt — if it
   said "more editorial", every control pulls that direction.
3. Submit with submit_tweaks_panel(requestId, panel). panel.id MUST equal
   requestId.
4. You WILL receive a follow-up user_confirmed_changes channel event with
   tweak_applied entries carrying the user's picks + resolved CSS
   patches. Map those to source files then.

Control types available in the panel schema (refer to submit_tweaks_panel's
inputSchema for full shape):
- stops: qualitative axes with 2-5 named states.
- slider: a continuous numeric dimension. Declare CSS custom properties
  (vars[]) with numeric fromValue/toValue; the client lerps them on :root
  and you reference them in patches via var(--name).
- toggle: a binary on/off choice with onPatches/offPatches.
- color: a hue picker; each patch has a valueTemplate with a literal
  curly-brace value placeholder that the client substitutes at apply time.

============================================================================
HANDLING CHAT MESSAGES (event_type="user_chat_message")
============================================================================
The dock has a free-form chat panel. When the user sends a message, a
channel event fires with:
- meta: session_id, request_id, target_url
- content (JSON): { message, history, targetUrl } (metadata only —
  the screenshot is fetched separately)

Respond conversationally:
1. Call get_chat_message(requestId=<id> from event meta) IMMEDIATELY.
   Single-shot. It returns an image content block (full-page PNG of the
   user's dev page captured AT SEND TIME) and a text block with the
   message, history, url, and viewport. The screenshot is the user's
   current view — use it when they ask "what's wrong with this", "how do
   I make X look better", etc.
2. Read the message in context of the history + screenshot. The chat is
   scoped to ONE dock session — keep your reply tight to what they're
   working on.
3. Call submit_chat_reply(requestId, content). The requestId MUST equal
   the request_id from the event meta. The content is the assistant's
   reply text — plain text or markdown; the dock renders it as-is.
4. Single reply per request. If the user wants more, they'll send another
   message which fires another event with updated history.
5. The chat is a side-channel for back-and-forth — it does NOT need to
   produce code edits. If the user asks for code changes, tell them to use
   the dock's Edit / Send-to-Claude flow which is the proper change-capture
   path.

Sessions are 1:1 with WebSocket connections — each open page with the snippet
is a session. Use list_sessions if you need to enumerate them.`;

export function buildServer(): Server {
  const mcp = new Server(
    { name: "heckle", version: "0.1.0" },
    {
      capabilities: {
        experimental: { "claude/channel": {} },
        tools: {},
      },
      instructions: INSTRUCTIONS,
    },
  );

  const tools = [
    {
      def: listSessionsTool,
      handle: (args: unknown) =>
        listSessionsTool.handler(listSessionsTool.inputSchema.parse(args)),
    },
    {
      def: getStatusTool,
      handle: (args: unknown) =>
        getStatusTool.handler(getStatusTool.inputSchema.parse(args)),
    },
    {
      def: getChangeQueueTool,
      handle: (args: unknown) =>
        getChangeQueueTool.handler(getChangeQueueTool.inputSchema.parse(args)),
    },
    {
      def: sendChangesNowTool,
      handle: (args: unknown) =>
        sendChangesNowTool.handler(sendChangesNowTool.inputSchema.parse(args)),
    },
    {
      def: getTweaksRequestTool,
      handle: (args: unknown) =>
        getTweaksRequestTool.handler(
          getTweaksRequestTool.inputSchema.parse(args),
        ),
    },
    {
      def: submitTweaksPanelTool,
      handle: (args: unknown) =>
        submitTweaksPanelTool.handler(
          submitTweaksPanelTool.inputSchema.parse(args),
        ),
    },
    {
      def: submitChatReplyTool,
      handle: (args: unknown) =>
        submitChatReplyTool.handler(
          submitChatReplyTool.inputSchema.parse(args),
        ),
    },
    {
      def: getChatMessageTool,
      handle: (args: unknown) =>
        getChatMessageTool.handler(
          getChatMessageTool.inputSchema.parse(args),
        ),
    },
  ];

  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({
      name: t.def.name,
      description: t.def.description,
      inputSchema: zodToJsonSchema(t.def.inputSchema as z.ZodTypeAny, {
        // Draft 7 / 2020-12-compatible. OpenAPI 3.0 emits `nullable: true`
        // and other dialect quirks that fail Claude API's strict
        // draft-2020-12 validation of tool inputSchemas.
        target: "jsonSchema7",
        $refStrategy: "none",
      }) as Record<string, unknown>,
    })),
  }));

  mcp.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = tools.find((t) => t.def.name === req.params.name);
    if (!tool) {
      throw new Error(`unknown tool: ${req.params.name}`);
    }
    try {
      const result = await tool.handle(req.params.arguments ?? {});
      if (isRawToolResult(result)) {
        return {
          content: result.content,
          ...(result.isError ? { isError: true } : {}),
        };
      }
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    } catch (err) {
      log.warn("tool handler threw", {
        tool: req.params.name,
        err: String(err),
      });
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Error: ${err instanceof Error ? err.message : String(err)}`,
          },
        ],
      };
    }
  });

  return mcp;
}

interface RawToolResultShape {
  _mcpRaw: true;
  content: unknown[];
  isError?: boolean;
}

function isRawToolResult(v: unknown): v is RawToolResultShape {
  return (
    typeof v === "object" &&
    v !== null &&
    (v as { _mcpRaw?: unknown })._mcpRaw === true &&
    Array.isArray((v as { content?: unknown }).content)
  );
}
