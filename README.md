# heckle

> Heckle your dev page from the browser. Claude Code listens.

An MCP server for [Claude Code](https://claude.com/claude-code) that turns
your local dev page into a live feedback surface. Add one `<script>` tag to
your dev HTML; a floating dock appears in the page. Click elements to leave
notes, edit text in place, tweak Tailwind classes in DevTools Elements, and
**edit CSS in the native DevTools Styles pane** — every change queues up.
Click "Send to Claude" and the batch ships through a Claude Code **Channel**;
Claude wakes, sees the structured payload, and proposes source-file edits.

No Chrome flags, no separate user-data-dir, no `chrome.debugger` API, no
extension to install. Just one script tag in your dev HTML.

![The heckle dock with a queued note, anchored to a chart on the dev page](docs/feedback-dock.png)

The dock has three modes:

- **Edit** — click to annotate, edit text in place, and capture DevTools
  changes (CSS, Tailwind classes, attributes). Confirm a batch and Claude
  proposes source edits.
- **Tweaks** — describe a direction ("more editorial", "denser", "playful")
  and Claude designs a small interactive panel of design choices for the
  live page. Adjust the controls, hit Apply, and Claude maps your picks
  back to source (typically a tokens/theme file).
- **Chat** — quick free-form back-and-forth scoped to the page you're
  looking at. Useful for "what's wrong with this layout?" without queuing
  an edit.

## Requirements

- **Claude Code ≥ 2.1.80** with claude.ai login (Channels are a research preview)
- **Node.js ≥ 20**
- A modern browser (anything that supports WebSocket + Shadow DOM, i.e. all of them)

## Install

```bash
git clone https://github.com/alexspeller/heckle ~/opensource/heckle
cd ~/opensource/heckle
npm install
npm run build
```

## How to use

### 1. Register the MCP server with Claude Code

Edit `~/.claude.json` and add (merge with what's already there):

```json
{
  "mcpServers": {
    "heckle": {
      "command": "node",
      "args": ["/Users/YOUR_USER/opensource/heckle/dist/server/index.js"]
    }
  }
}
```

Replace the path. Then launch Claude Code:

```bash
claude --dangerously-load-development-channels server:heckle
```

The dev flag is required during the Channels research preview. Once approved
on a marketplace it becomes `--channels plugin:heckle@<marketplace>`.
Run `/mcp` in the prompt to confirm `heckle` is connected.

### 2. Add the script tag to your dev HTML

Two flavours depending on whether your dev URL is HTTP or HTTPS.

#### Plain HTTP dev (e.g. `http://localhost:3000`)

In your dev HTML (Rails layout, Vite `index.html`, Next.js `_app.tsx`, etc.):

```html
<script src="http://localhost:9223/heckle.js" defer></script>
```

That's it. Reload the page; a "Feedback" dock appears bottom-right.

#### HTTPS dev with a reverse proxy (Caddy, nginx, ...)

If your dev URL is HTTPS you can't load `http://localhost:9223/heckle.js` (mixed
content) and a page-script can't open `ws://localhost:9223/ws` either. Route
the heckle endpoints through your existing proxy. **Caddy example:**

```Caddyfile
localhost:5000 {
    handle_path /__heckle/* {
        reverse_proxy localhost:9223
    }
    # ... your existing routes
}
```

(Full example: [`docs/caddy-example.caddyfile`](docs/caddy-example.caddyfile).)

Then in your HTML:

```html
<script src="/__heckle/heckle.js" defer></script>
```

The client derives the WebSocket URL from its own `src`, so this just works
as `wss://localhost:5000/__heckle/ws`. No mixed-content issue.

### 3. Make it dev-only

Don't ship the script tag to production. A typical pattern:

```erb
<%# Rails example %>
<% if Rails.env.development? %>
  <script src="/__heckle/heckle.js" defer></script>
<% end %>
```

```ts
// React/Vite example: import in dev entry conditionally
if (import.meta.env.DEV) {
  const tag = document.createElement("script");
  tag.src = "/__heckle/heckle.js";
  tag.defer = true;
  document.head.appendChild(tag);
}
```

### 4. Use it

**Edit mode** (queue concrete changes, then ship a batch):

- **Click "Edit" in the dock** → enables capture mode.
- **Hover + click an element** → opens a note popup. Type something like
  "make this blue", click Save.
- **"Edit text" in the panel** → makes the selected element's text editable
  via `contenteditable='plaintext-only'`. Diff captured on blur.
- **In DevTools → Elements**: edit `class="..."` (Tailwind) or any other
  attribute on the selected element → captured as `attribute_tweak`.
- **In DevTools → Elements → Styles**: change CSS properties on the selected
  element → captured as `css_property_change` (computed-style polling, see
  [docs/architecture.md](docs/architecture.md)).
- **Dismiss** items with the `×`. **Send to Claude** flushes the queue.

Within ~1 second Claude Code wakes up with a `<channel source="heckle" ...>`
payload describing every change, and starts proposing source edits.

**Tweaks mode** (let Claude propose interactive design choices):

- Click **Tweaks** in the dock, optionally describe a direction
  ("more editorial", "denser", "what if this were brutalist?"), and submit.
- Claude receives a full-page screenshot + serialized DOM and designs a
  small panel of controls (segmented stops, sliders, toggles, color
  pickers) tailored to the surface. The controls render live in the page.
- Adjust the controls to taste. Each pick applies CSS to the live page
  immediately. Hit **Apply** to send your selections back as
  `tweak_applied` changes — Claude maps them to source (typically a
  tokens/theme file).

**Chat mode** (free-form conversation about what you're looking at):

- Click **Chat** and ask Claude something about the current page —
  "what's wrong with this layout?", "why does this feel cramped?".
- Claude gets the message, history, and a fresh full-page screenshot,
  and replies inline in the dock. No code edits — use Edit/Tweaks for
  that.

## Environment

| Var                | Default | Notes |
|--------------------|---------|-------|
| `HECKLE_PORT`      | `9223`  | HTTP+WS port. The MCP server binds to `127.0.0.1` only. |
| `HECKLE_LOG_LEVEL` | `info`  | `debug` / `info` / `warn` / `error`. Writes to stderr. |
| `HECKLE_BIND`      | `127.0.0.1` | Bind address. Set to `0.0.0.0` if your reverse proxy runs in Docker and connects via `host.docker.internal`. |

## What's captured

Each confirmed batch is a JSON payload (`ConfirmPayload`) with a `changes[]`
array. Each change has one of five kinds:

| Kind                   | Fields |
|------------------------|--------|
| `click_annotation`     | `selector`, `xpath`, `rect`, `textExcerpt`, `elementOuterHtml`, optional `note` |
| `text_edit`            | `selector`, `xpath`, `before`, `after` |
| `attribute_tweak`      | `selector`, `xpath`, `attribute`, `before`, `after` |
| `css_property_change`  | `selector`, `xpath`, `property`, `before`, `after`, `edits` |
| `tweak_applied`        | `panelId`, `controlId`, `controlLabel`, `controlType`, `value`, `patches[]` |

All carry `id`, `createdAt`, optional `note`, and an optional element
thumbnail (`thumbnailDataUrl`) so the dock can render a recognizable
preview per row. Tweaks and Chat requests additionally fetch a full-page
screenshot at request time (delivered to Claude via the `get_tweaks_request`
/ `get_chat_message` tools).

## Limitations and notes

- **Personal-use tool.** The HTTP+WS server binds `127.0.0.1` only, but any
  process on your machine can connect to it while it's running. Same threat
  model as `localhost` dev servers in general.
- **CSS noise.** A single source-level CSS change (e.g. `color: red → green`)
  often produces several `css_property_change` rows — every property defaulting
  to `currentColor` cascades. The client de-duplicates obvious cascades (rows
  whose new value is shared across multiple changed properties get collapsed
  to the shortest-named one), but it's heuristic. The MCP server's
  `instructions` string tells Claude to treat related rows as a group.
- **Cross-origin iframes** are out of scope for v1. The script only mounts
  on the top frame.
- **No reply tool for Edit-mode confirms.** Claude responds in your
  terminal for queued edits — one-way payload flow. (Chat replies do come
  back through the dock; that's a separate path.)

## Architecture

See [`docs/architecture.md`](docs/architecture.md). Summary:

```
Your dev page  ──<script src="heckle.js">──▶  127.0.0.1:9223 (MCP server's HTTP)
       │                                       │
       └────WebSocket──────────────────────────┘
                                               │
                                               ▼
                                          Claude Code
                                  (notifications/claude/channel)
```

The dock is a Preact app in a closed Shadow DOM. All capture logic
(click-to-select, attribute MutationObserver, computed-style polling,
contenteditable text edits) runs in-page. The MCP server is a buffer +
channel emitter — it doesn't drive the browser at all.

## Development

```bash
npm run build       # vite build client → embed bundle → tsc server
npm run typecheck
npm run test        # unit tests
npm run test:e2e    # integration: real Chromium via Playwright
npm run test:all
```

## License

MIT
