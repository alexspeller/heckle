# Architecture

## Data flow

```
┌──────────────────────────────────────────────────────────────────────┐
│ Browser (any modern browser, default profile)                        │
│                                                                      │
│  ┌──────────────────────────────────────────────────────────────┐    │
│  │ Dev page                                                     │    │
│  │   <script src="…/heckle.js" defer>                              │    │
│  │   ┌────────────────────────────────────────────────────────┐ │    │
│  │   │ heckle.js (Preact dock in closed Shadow DOM)              │ │    │
│  │   │   - click-to-select                                    │ │    │
│  │   │   - contenteditable text edits                         │ │    │
│  │   │   - MutationObserver on selected elements (attrs)      │ │    │
│  │   │   - getComputedStyle polling on selected elements      │ │    │
│  │   └──────────────────────┬─────────────────────────────────┘ │    │
│  └──────────────────────────┼───────────────────────────────────┘    │
└─────────────────────────────┼───────────────────────────────────────┘
                              │ WebSocket (ws or wss-via-proxy)
                              ▼
                  ┌─────────────────────────────┐
                  │ heckle MCP server │
                  │   - http://127.0.0.1:9223   │
                  │     /heckle.js  (the bundle)   │
                  │     /ws      (WebSocket)    │
                  │   - stdio MCP transport     │
                  └─────────────┬───────────────┘
                                │ notifications/claude/channel
                                ▼
                  ┌─────────────────────────────┐
                  │        Claude Code          │
                  │  <channel source="browser-  │
                  │   feedback" …>JSON</channel>│
                  └─────────────────────────────┘
```

## Pivot history

### v0 plan (abandoned)

Original plan was a CDP sidecar: launch Chrome with `--remote-debugging-port`,
attach as a second CDP client, inject the dock via
`Page.addScriptToEvaluateOnNewDocument`, capture CSS edits via
`CSS.styleSheetChanged`. We invalidated this approach during
implementation:

1. Blink's `g_frontend_operation_counter` (`inspector_css_agent.cc`,
   anonymous namespace) is process-global. Every Styles-pane edit
   increments it; `styleSheetChanged` is suppressed for **all attached
   CDP clients** while it's > 0.
2. `InspectorCSSAgent` keeps **per-client stylesheet state**. Reading
   `getStyleSheetText` from a second client returns the original baseline
   even after another client has edited via `setStyleTexts`.
3. `getComputedStyle` from a second client DOES reflect edits — but it
   means we need polling, not events.

### v0.5 (also abandoned, briefly)

We pivoted to "MCP server attaches via CDP and polls computed styles" —
worked, verified by test, but ran into Chrome's policy: `--remote-debugging-port`
is refused on the default user-data-dir (security mitigation against
session-cookie theft). Asking users to maintain a parallel debug profile
with Chrome Sync was viable but ergonomically poor.

### v1 (this design)

Drop CDP entirely. Ship a tiny IIFE bundle the user loads via a
`<script>` tag. Capture happens in-page using only normal Web APIs:
`getComputedStyle`, `MutationObserver`, `contenteditable`. The MCP
server becomes a thin HTTP+WS endpoint that buffers a queue per WS
connection and emits a Channel notification on confirm.

## Capture paths by change kind

| Change kind            | Mechanism (all client-side, in `src/client/modes/`)                                      |
|------------------------|------------------------------------------------------------------------------------------|
| `click_annotation`     | `select.ts` — pointermove highlight + click capture; `composedPath()[0]` for shadow piercing. |
| `text_edit`            | `contenteditable.ts` — sets `contenteditable='plaintext-only'`; diff on blur.            |
| `attribute_tweak`      | `attributes.ts` — `MutationObserver` on selected element, 300ms sticky debounce to reject framework re-render flip-backs. |
| `css_property_change`  | `css.ts` — `getComputedStyle` poll every 400ms; emit per-property deltas; collapse cascade-derived changes to the shortest-named root. |

## Component map

```
src/
├── server/
│   ├── index.ts              # stdio MCP + http+ws server start, SIGINT cleanup
│   ├── mcp.ts                # Server ctor, capabilities, instructions, tools
│   ├── http/
│   │   └── server.ts         # GET /heckle.js, /healthz; WS /ws; binds 127.0.0.1
│   ├── session/
│   │   ├── session.ts        # one per WS connection; ChangeQueue + ws bridge
│   │   ├── change-queue.ts   # in-memory, (selector,property) folding
│   │   └── registry.ts       # sessions singleton; gc() drops dead ws
│   ├── channel/
│   │   └── emit.ts           # mcp.notification('notifications/claude/channel')
│   ├── tools/                # list_sessions, get_status, get_change_queue, send_changes_now
│   ├── generated/
│   │   └── client-bundle.ts  # @generated; CLIENT_BUNDLE = ".." (Vite output)
│   └── util/                 # logger (stderr), ids (nanoid)
├── client/                   # injected dock; bundled to dist/client/bundle.js
│   ├── main.tsx              # IIFE entry, mount closed Shadow DOM
│   ├── app.tsx               # Preact root + components
│   ├── bridge.ts             # WebSocket bridge; URL derived from script src
│   ├── modes/
│   │   ├── select.ts
│   │   ├── contenteditable.ts
│   │   ├── attributes.ts
│   │   └── css.ts            # computed-style poll + cascade dedup
│   ├── selector.ts           # [data-testid] > [data-test] > #id > [name] > nth-of-type
│   ├── beforeunload.ts
│   ├── styles.css            # scoped in Shadow DOM
│   └── util/ids.ts
└── shared/
    ├── types.ts              # Change discriminated union + ConfirmPayload
    └── protocol.ts           # zod schemas for ToServer / FromServer
```

## Lifecycle

1. User loads dev page; `heckle.js` runs.
2. Bootstrap mounts a closed Shadow DOM host, starts the Preact app.
3. App opens a WebSocket (URL derived from script `src`).
4. Server creates a Session per WS connection, registers it.
5. Client sends `hello` with viewport + URL; server replies with
   `queue_snapshot` (initially empty) + `status`.
6. User toggles edit mode; client starts CSS poll, hover-highlight,
   click-capture.
7. User selects an element. Client `watch()`es it on attrs + CSS observers.
8. User annotates / edits in DevTools. Client sends `add_change` per item.
9. Server appends to ChangeQueue, broadcasts updated `queue_snapshot`.
10. User clicks "Send to Claude"; client sends `confirm`.
11. Server snapshots the queue, calls
    `mcp.notification({ method: "notifications/claude/channel", params: {...} })`,
    clears the queue, broadcasts `queue_snapshot: []` + `confirmed: N`.
12. Claude Code wakes; sees `<channel source="heckle" …>`;
    proposes source edits.

## Reconnect / lifecycle edge cases

- **Page reload** — fresh WS connection, fresh Session. Server's old
  Session GC's after the WS close. Queue is per-Session so reload clears.
- **Server restart** — clients' WebSockets fail; client reconnects with
  exponential backoff (500ms → max 10s).
- **Multi-tab** — each tab is its own Session. `list_sessions` shows them
  all. `send_changes_now({sessionId})` targets one specifically.
- **HMR / Vite dev** — module replacement reloads the page; heckle's
  `__heckleLoaded` guard plus IIFE pattern means double-loads no-op.

## Plugin packaging

```
.claude-plugin/
└── plugin.json          # {name, description, version, author, license}
.mcp.json                # mcpServers.heckle.{command, args}
```

During the Channels research preview, channels can't load via
`/plugin install` directly — they require
`--dangerously-load-development-channels`. So for v1, the recommended
install path is direct user-level `.mcp.json` registration (see README).

Once the channel is approved on a marketplace, users will install via
`/plugin install heckle@<marketplace>` and run
`claude --channels plugin:heckle@<marketplace>`.
