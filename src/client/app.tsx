import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type {
  Change,
  ClickAnnotation,
  TweakApplied,
  TweakControl,
  TweaksPanel,
} from "../shared/types.js";
import type { FromServer } from "../shared/protocol.js";
import { deriveWsUrl, openBridge } from "./bridge.js";
import { stableSelector, xpathOf } from "./selector.js";
import { installSelect } from "./modes/select.js";
import { ContentEditableController } from "./modes/contenteditable.js";
import { SelectedAttrWatcher } from "./modes/attributes.js";
import { ComputedStyleObserver } from "./modes/css.js";
import { installBeforeUnload } from "./beforeunload.js";
import { newId } from "./util/ids.js";
import {
  load as loadChatHistory,
  save as saveChatHistory,
} from "./chat-storage.js";
import {
  captureElementThumb,
  captureScreenshot,
  serializeDom,
} from "./tweaks/capture.js";
import {
  applyPanel,
  buildDefaultSelections,
  clearPanel,
  defaultSelectionFor,
  isDefaultValue,
  resolvePatchesForValue,
  type Selections,
} from "./tweaks/apply.js";

const DOCK_TITLE = "Feedback";

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { top: r.top, left: r.left, width: r.width, height: r.height };
}

function kindLabel(k: Change["kind"]): string {
  switch (k) {
    case "css_property_change": return "CSS";
    case "click_annotation": return "Note";
    case "text_edit": return "Text edit";
    case "attribute_tweak": return "Attribute";
    case "tweak_applied": return "Tweak";
  }
}

function changeSummary(c: Change): string {
  switch (c.kind) {
    case "css_property_change":
      return `${c.selector} { ${c.property}: ${truncate(c.after, 30)} }`;
    case "click_annotation":
      return c.selector;
    case "text_edit":
      return `${c.selector}: "${truncate(c.after, 40)}"`;
    case "attribute_tweak":
      return `${c.selector} @${c.attribute}`;
    case "tweak_applied":
      return `${c.controlLabel}: ${c.value}`;
  }
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

interface Selected {
  el: Element;
  rect: Rect;
}

interface TweaksState {
  composerOpen: boolean;
  promptDraft: string;
  pendingRequestId: string | null;
  panel: TweaksPanel | null;
  selections: Selections;
  error: string | null;
}

const EMPTY_TWEAKS: TweaksState = {
  composerOpen: false,
  promptDraft: "",
  pendingRequestId: null,
  panel: null,
  selections: {},
  error: null,
};

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Outgoing pending: present until chat_reply or chat_error lands. */
  pending?: boolean;
  /** Failed to deliver / agent errored. */
  error?: string;
}

interface ChatState {
  open: boolean;
  draft: string;
  messages: ChatMessage[];
  /** Map requestId -> the user-message id we're waiting on a reply for. */
  inFlight: Record<string, string>;
}

const EMPTY_CHAT: ChatState = {
  open: false,
  draft: "",
  messages: [],
  inFlight: {},
};

function initialChatState(): ChatState {
  // Restore from localStorage so chats survive page reload. Pending state
  // can't survive (the WS request id is gone) so we drop pending markers.
  const restored = loadChatHistory().map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    ...(m.error !== undefined ? { error: m.error } : {}),
  }));
  return {
    open: false,
    draft: "",
    messages: restored,
    inFlight: {},
  };
}

/** Last N turns we forward to the agent for context. */
const CHAT_HISTORY_TURNS = 20;

interface AppState {
  changes: Change[];
  editMode: boolean;
  expanded: boolean;
  hoverRect: Rect | null;
  selected: Selected | null;
  noteDraft: string;
  confirming: boolean;
  tweaks: TweaksState;
  chat: ChatState;
}

function App(): preact.JSX.Element {
  const [state, setState] = useState<AppState>({
    changes: [],
    editMode: false,
    expanded: true,
    hoverRect: null,
    selected: null,
    noteDraft: "",
    confirming: false,
    tweaks: EMPTY_TWEAKS,
    chat: initialChatState(),
  });

  // Persist chat history (excluding pending state) to localStorage on
  // every change. Survives page reload; scoped per origin.
  useEffect(() => {
    saveChatHistory(
      state.chat.messages
        .filter((m) => !m.pending)
        .map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          ...(m.error !== undefined ? { error: m.error } : {}),
        })),
    );
  }, [state.chat.messages]);

  const stateRef = useRef(state);
  stateRef.current = state;

  const queueSizeRef = useRef(0);
  queueSizeRef.current = state.changes.length;

  const selectCtl = useRef<ReturnType<typeof installSelect> | null>(null);
  const editCtl = useRef<ContentEditableController | null>(null);
  const attrCtl = useRef<SelectedAttrWatcher | null>(null);
  const cssObs = useRef<ComputedStyleObserver | null>(null);
  const bridgeRef = useRef<ReturnType<typeof openBridge> | null>(null);
  /** (selector::property) keys for which we've already fired a thumb capture. */
  const cssThumbSeen = useRef<Set<string>>(new Set());

  const send = (msg: Parameters<NonNullable<typeof bridgeRef.current>["send"]>[0]): void => {
    bridgeRef.current?.send(msg);
  };

  const onServerMsg = (msg: FromServer): void => {
    switch (msg.t) {
      case "queue_snapshot":
        setState((s) => ({ ...s, changes: msg.changes }));
        break;
      case "status":
        setState((s) => ({ ...s, editMode: msg.editMode }));
        break;
      case "confirmed":
        setState((s) => ({
          ...s,
          confirming: false,
          // Confirm clears the queue server-side; also retire any live tweaks
          // panel so the user starts fresh next time.
          tweaks: retirePanel(s.tweaks),
        }));
        break;
      case "error":
        console.error("[heckle]", msg.message);
        setState((s) => ({ ...s, confirming: false }));
        break;
      case "pong":
        break;
      case "tweaks_pending":
        // Server acknowledged the request; nothing to do, the UI is already
        // in pending state.
        break;
      case "tweaks_panel":
        setState((s) => {
          if (
            s.tweaks.pendingRequestId !== msg.panel.id &&
            s.tweaks.pendingRequestId !== null
          ) {
            // Panel for an older request; ignore.
            return s;
          }
          clearPanel();
          const selections = buildDefaultSelections(msg.panel);
          applyPanel(msg.panel, selections);
          return {
            ...s,
            tweaks: {
              composerOpen: false,
              promptDraft: "",
              pendingRequestId: null,
              panel: msg.panel,
              selections,
              error: null,
            },
          };
        });
        break;
      case "tweaks_error":
        setState((s) => ({
          ...s,
          tweaks: { ...s.tweaks, pendingRequestId: null, error: msg.message },
        }));
        break;
      case "chat_pending":
        // Server acknowledged; UI is already showing the user message + a
        // pending placeholder.
        break;
      case "chat_reply":
        setState((s) => {
          const userMsgId = s.chat.inFlight[msg.requestId];
          const inFlight = { ...s.chat.inFlight };
          delete inFlight[msg.requestId];
          // Drop the pending flag from the user message; append assistant reply.
          const messages = s.chat.messages.map((m) =>
            m.id === userMsgId ? { ...m, pending: false } : m,
          );
          messages.push({
            id: newId(),
            role: "assistant",
            content: msg.content,
          });
          return { ...s, chat: { ...s.chat, messages, inFlight } };
        });
        break;
      case "chat_error":
        setState((s) => {
          const userMsgId = s.chat.inFlight[msg.requestId];
          const inFlight = { ...s.chat.inFlight };
          delete inFlight[msg.requestId];
          const messages = s.chat.messages.map((m) =>
            m.id === userMsgId
              ? { ...m, pending: false, error: msg.message }
              : m,
          );
          return { ...s, chat: { ...s.chat, messages, inFlight } };
        });
        break;
    }
  };

  async function sendChatMessage(): Promise<void> {
    const draft = stateRef.current.chat.draft.trim();
    if (!draft) return;
    const userId = newId();
    const requestId = newId();
    const userMsg: ChatMessage = {
      id: userId,
      role: "user",
      content: draft,
      pending: true,
    };
    setState((s) => ({
      ...s,
      chat: {
        ...s.chat,
        draft: "",
        messages: [...s.chat.messages, userMsg],
        inFlight: { ...s.chat.inFlight, [requestId]: userId },
      },
    }));
    // Build history (exclude the just-added pending message).
    const history = stateRef.current.chat.messages
      .filter((m) => !m.error)
      .slice(-CHAT_HISTORY_TURNS)
      .map((m) => ({ role: m.role, content: m.content }));
    // Capture the page screenshot at send time. If capture fails, we still
    // send the message — the agent's get_chat_message tool will skip the
    // image block and return text-only.
    let screenshotDataUrl = "";
    try {
      screenshotDataUrl = await captureScreenshot();
    } catch (err) {
      console.warn("[heckle] chat screenshot failed", err);
    }
    send({
      t: "chat_message",
      requestId,
      content: draft,
      history,
      screenshotDataUrl,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio,
      },
      url: window.location.href,
    });
  }

  function toggleChat(): void {
    setState((s) => ({ ...s, chat: { ...s.chat, open: !s.chat.open } }));
  }

  useEffect(() => {
    bridgeRef.current = openBridge({
      url: deriveWsUrl(),
      onMessage: onServerMsg,
      onState: (s) => {
        if (s === "open") {
          send({
            t: "hello",
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
              devicePixelRatio: window.devicePixelRatio,
            },
            userAgent: navigator.userAgent,
            url: window.location.href,
          });
        }
      },
    });

    const uninstallBeforeUnload = installBeforeUnload(
      () => queueSizeRef.current,
    );

    return (): void => {
      uninstallBeforeUnload();
      selectCtl.current?.destroy();
      editCtl.current?.stop();
      attrCtl.current?.unwatch();
      bridgeRef.current?.close();
      bridgeRef.current = null;
      clearPanel();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Install select/attr/css controllers once.
  useEffect(() => {
    editCtl.current = new ContentEditableController({
      onEdit: (edit, el) => addChangeWithThumb(edit, el),
    });
    attrCtl.current = new SelectedAttrWatcher({
      onTweak: (tweak, el) => addChangeWithThumb(tweak, el),
    });
    cssObs.current = new ComputedStyleObserver({
      onChange: (change, el) => {
        send({ t: "add_change", change });
        const key = `${change.selector}::${change.property}`;
        if (cssThumbSeen.current.has(key)) return;
        cssThumbSeen.current.add(key);
        void captureElementThumb(el).then((thumb) => {
          if (!thumb) return;
          send({
            t: "add_change",
            change: { ...change, thumbnailDataUrl: thumb },
          });
        });
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // CSS poll runs only when edit mode is on.
  useEffect(() => {
    cssObs.current?.setPolling(state.editMode);
  }, [state.editMode]);

  useEffect(() => {
    if (state.editMode && !selectCtl.current) {
      selectCtl.current = installSelect(
        document.getElementById("__heckle_host") ?? document,
        {
          onHover: (el) => {
            setState((s) => ({
              ...s,
              hoverRect: el ? rectOf(el) : null,
            }));
          },
          onPick: (el) => {
            pickElement(el);
          },
        },
      );
    }
    selectCtl.current?.setEnabled(state.editMode);
  }, [state.editMode]);

  function pickElement(el: Element): void {
    setState((s) => ({
      ...s,
      selected: { el, rect: rectOf(el) },
      noteDraft: "",
      hoverRect: null,
    }));
    attrCtl.current?.watch(el);
    cssObs.current?.watch(el);
    send({
      t: "select_element",
      selector: stableSelector(el),
      xpath: xpathOf(el),
    });
  }

  function closePanel(): void {
    setState((s) => ({ ...s, selected: null, noteDraft: "" }));
  }

  function saveNote(): void {
    const sel = state.selected;
    const note = state.noteDraft.trim();
    if (!sel || !note) {
      closePanel();
      return;
    }
    const ann: ClickAnnotation = {
      id: newId(),
      kind: "click_annotation",
      createdAt: new Date().toISOString(),
      note,
      selector: stableSelector(sel.el),
      xpath: xpathOf(sel.el),
      rect: {
        x: sel.rect.left,
        y: sel.rect.top,
        width: sel.rect.width,
        height: sel.rect.height,
      },
      textExcerpt: truncate(sel.el.textContent ?? "", 120),
      elementOuterHtml: truncate(sel.el.outerHTML, 2048),
    };
    addChangeWithThumb(ann, sel.el);
    closePanel();
  }

  function startEditText(): void {
    const sel = state.selected;
    if (!sel) return;
    editCtl.current?.start(sel.el);
    closePanel();
  }

  function addChangeWithThumb(change: Change, el: Element): void {
    send({ t: "add_change", change });
    void captureElementThumb(el).then((thumb) => {
      if (!thumb) return;
      send({
        t: "add_change",
        change: { ...change, thumbnailDataUrl: thumb },
      });
    });
  }

  function dismiss(id: string): void {
    send({ t: "remove_change", id });
  }

  function confirm(): void {
    setState((s) => ({ ...s, confirming: true }));
    send({ t: "confirm" });
  }

  function toggleEditMode(): void {
    send({ t: "set_edit_mode", on: !state.editMode });
  }

  // --------------- Tweaks handlers ---------------

  function openTweaksComposer(): void {
    setState((s) => ({
      ...s,
      tweaks: { ...s.tweaks, composerOpen: true, error: null },
    }));
  }

  function closeTweaksComposer(): void {
    setState((s) => ({
      ...s,
      tweaks: { ...s.tweaks, composerOpen: false, promptDraft: "" },
    }));
  }

  async function askTweaks(): Promise<void> {
    const existing = state.tweaks.panel;
    if (existing) {
      // Dropping the old panel before asking for a new one.
      retireLivePanel(existing);
    }
    const requestId = newId();
    setState((s) => ({
      ...s,
      tweaks: {
        ...s.tweaks,
        composerOpen: false,
        pendingRequestId: requestId,
        panel: null,
        selections: {},
        error: null,
      },
    }));
    const prompt = state.tweaks.promptDraft.trim();
    try {
      const [screenshotDataUrl, dom] = await Promise.all([
        captureScreenshot(),
        Promise.resolve(serializeDom()),
      ]);
      send({
        t: "request_tweaks",
        requestId,
        prompt: prompt || undefined,
        screenshotDataUrl,
        dom,
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          devicePixelRatio: window.devicePixelRatio,
        },
        url: window.location.href,
      });
    } catch (err) {
      console.error("[heckle] tweaks capture failed", err);
      setState((s) => ({
        ...s,
        tweaks: {
          ...s.tweaks,
          pendingRequestId: null,
          error: `Couldn't capture page: ${String(err)}`,
        },
      }));
    }
  }

  function cancelPendingTweaks(): void {
    const id = state.tweaks.pendingRequestId;
    if (!id) return;
    send({ t: "cancel_tweaks", requestId: id });
    setState((s) => ({
      ...s,
      tweaks: { ...s.tweaks, pendingRequestId: null },
    }));
  }

  function onControlChange(control: TweakControl, value: string): void {
    const panel = state.tweaks.panel;
    if (!panel) return;
    const selections: Selections = {
      ...state.tweaks.selections,
      [control.id]: value,
    };
    applyPanel(panel, selections);
    setState((s) => ({
      ...s,
      tweaks: { ...s.tweaks, selections },
    }));
    syncControlChange(panel, control, value);
  }

  function syncControlChange(
    panel: TweaksPanel,
    control: TweakControl,
    value: string,
  ): void {
    const rowId = tweakRowId(panel.id, control.id);
    if (isDefaultValue(control, value)) {
      send({ t: "remove_change", id: rowId });
      return;
    }
    const change: TweakApplied = {
      id: rowId,
      kind: "tweak_applied",
      createdAt: new Date().toISOString(),
      panelId: panel.id,
      controlId: control.id,
      controlLabel: control.label,
      controlType: control.type,
      value,
      patches: resolvePatchesForValue(control, value),
      prompt: panel.prompt,
      rationale: panel.rationale,
    };
    send({ t: "add_change", change });
  }

  function resetTweaks(): void {
    const panel = state.tweaks.panel;
    if (!panel) return;
    for (const c of panel.controls) {
      send({ t: "remove_change", id: tweakRowId(panel.id, c.id) });
    }
    const selections = buildDefaultSelections(panel);
    applyPanel(panel, selections);
    setState((s) => ({
      ...s,
      tweaks: { ...s.tweaks, selections },
    }));
  }

  function closeTweaksPanel(): void {
    const panel = state.tweaks.panel;
    if (panel) retireLivePanel(panel);
    setState((s) => ({ ...s, tweaks: EMPTY_TWEAKS }));
  }

  function retireLivePanel(panel: TweaksPanel): void {
    clearPanel();
    for (const c of panel.controls) {
      send({ t: "remove_change", id: tweakRowId(panel.id, c.id) });
    }
  }

  const { changes, editMode, expanded, hoverRect, selected, tweaks } = state;

  return (
    <>
      {hoverRect && editMode && (
        <div
          class="overlay"
          style={{
            top: `${hoverRect.top}px`,
            left: `${hoverRect.left}px`,
            width: `${hoverRect.width}px`,
            height: `${hoverRect.height}px`,
          }}
        />
      )}
      <div class="dock" role="region" aria-label="Browser feedback dock">
        <div class="dock-bar">
          <span class="dock-title">{DOCK_TITLE}</span>
          {changes.length > 0 && (
            <span class="dock-badge" aria-label="queued changes">
              {changes.length}
            </span>
          )}
          <button
            class={`dock-btn${editMode ? " on" : ""}`}
            onClick={toggleEditMode}
          >
            {editMode ? "Edit: on" : "Edit: off"}
          </button>
          <button
            class="dock-btn"
            onClick={openTweaksComposer}
            disabled={tweaks.pendingRequestId !== null}
          >
            Tweaks
          </button>
          <button
            class={`dock-btn${state.chat.open ? " on" : ""}`}
            onClick={toggleChat}
            aria-label="Toggle chat"
          >
            Chat
            {Object.keys(state.chat.inFlight).length > 0 && " …"}
          </button>
          <button
            class="dock-btn"
            onClick={() =>
              setState((s) => ({ ...s, expanded: !s.expanded }))
            }
            aria-label={expanded ? "Collapse" : "Expand"}
          >
            {expanded ? "–" : "+"}
          </button>
        </div>
        {expanded && state.chat.open && (
          <ChatPanel
            messages={state.chat.messages}
            draft={state.chat.draft}
            onDraftChange={(v) =>
              setState((s) => ({ ...s, chat: { ...s.chat, draft: v } }))
            }
            onSend={sendChatMessage}
          />
        )}
        {expanded && !state.chat.open && (
          <>
            <div class="dock-body">
              {tweaks.composerOpen && (
                <TweaksComposer
                  draft={tweaks.promptDraft}
                  onDraftChange={(v) =>
                    setState((s) => ({
                      ...s,
                      tweaks: { ...s.tweaks, promptDraft: v },
                    }))
                  }
                  onAsk={() => void askTweaks()}
                  onCancel={closeTweaksComposer}
                />
              )}
              {tweaks.pendingRequestId !== null && (
                <div class="tweaks-pending">
                  <span>Designing tweaks…</span>
                  <button class="dock-btn" onClick={cancelPendingTweaks}>
                    Cancel
                  </button>
                </div>
              )}
              {tweaks.error && (
                <div class="tweaks-error">{tweaks.error}</div>
              )}
              {tweaks.panel && (
                <TweaksPanelView
                  panel={tweaks.panel}
                  selections={tweaks.selections}
                  onControlChange={onControlChange}
                  onReset={resetTweaks}
                  onClose={closeTweaksPanel}
                />
              )}
              {changes.length === 0 &&
                !tweaks.composerOpen &&
                tweaks.pendingRequestId === null &&
                !tweaks.panel && (
                  <div class="empty">
                    {editMode
                      ? "Click elements, annotate in DevTools"
                      : "Turn on Edit mode to start"}
                  </div>
                )}
              {changes.map((c) => (
                <div class="change-row" key={c.id}>
                  {c.thumbnailDataUrl ? (
                    <img class="change-thumb" src={c.thumbnailDataUrl} alt="" />
                  ) : (
                    <div class="change-thumb" />
                  )}
                  <div class="change-meta">
                    <div class="change-kind">{kindLabel(c.kind)}</div>
                    {c.note && <div class="change-note">{c.note}</div>}
                    <div class="change-sel">{changeSummary(c)}</div>
                  </div>
                  <button
                    class="change-dismiss"
                    title="Dismiss"
                    onClick={() => dismiss(c.id)}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
            {changes.length > 0 && (
              <div class="confirm-bar">
                <button
                  class="dock-btn primary"
                  onClick={confirm}
                  disabled={state.confirming}
                >
                  {state.confirming ? "Sending…" : "Send to Claude"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
      {selected && (
        <div
          class="panel"
          style={{
            top: `${Math.max(
              16,
              Math.min(
                selected.rect.top + selected.rect.height + 6,
                window.innerHeight - 240,
              ),
            )}px`,
            left: `${Math.max(
              16,
              Math.min(selected.rect.left, window.innerWidth - 300),
            )}px`,
          }}
        >
          <label>Note</label>
          <textarea
            autofocus
            value={state.noteDraft}
            placeholder="What should Claude change here?"
            onInput={(ev) =>
              setState((s) => ({
                ...s,
                noteDraft: (ev.target as HTMLTextAreaElement).value,
              }))
            }
            onKeyDown={(ev) => {
              if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
                saveNote();
              } else if (ev.key === "Escape") {
                closePanel();
              }
            }}
          />
          <div class="row">
            <button class="dock-btn" onClick={closePanel}>
              Cancel
            </button>
            <button class="dock-btn" onClick={startEditText}>
              Edit text
            </button>
            <button class="dock-btn primary" onClick={saveNote}>
              Save
            </button>
          </div>
        </div>
      )}
    </>
  );
}

function tweakRowId(panelId: string, controlId: string): string {
  return `tweak:${panelId}:${controlId}`;
}

interface ChatPanelProps {
  messages: ChatMessage[];
  draft: string;
  onDraftChange: (v: string) => void;
  onSend: () => void | Promise<void>;
}

function ChatPanel({
  messages,
  draft,
  onDraftChange,
  onSend,
}: ChatPanelProps): preact.JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, messages[messages.length - 1]?.content]);

  return (
    <div class="chat-panel">
      <div class="chat-scroll" ref={scrollRef}>
        {messages.length === 0 && (
          <div class="empty">
            Ask Claude anything about this page.
          </div>
        )}
        {messages.map((m) => (
          <div class={`chat-msg chat-msg-${m.role}`} key={m.id}>
            <div class="chat-msg-content">{m.content}</div>
            {m.pending && <div class="chat-msg-status">Sending…</div>}
            {m.error && (
              <div class="chat-msg-status chat-msg-error">{m.error}</div>
            )}
          </div>
        ))}
      </div>
      <div class="chat-composer">
        <textarea
          autofocus
          value={draft}
          placeholder="Type a message…"
          onInput={(ev) =>
            onDraftChange((ev.target as HTMLTextAreaElement).value)
          }
          onKeyDown={(ev) => {
            if (ev.key === "Enter" && !ev.shiftKey) {
              ev.preventDefault();
              onSend();
            }
          }}
        />
        <button
          class="dock-btn primary"
          onClick={onSend}
          disabled={!draft.trim()}
        >
          Send
        </button>
      </div>
    </div>
  );
}

function retirePanel(t: TweaksState): TweaksState {
  if (t.panel) clearPanel();
  return EMPTY_TWEAKS;
}

interface TweaksComposerProps {
  draft: string;
  onDraftChange: (v: string) => void;
  onAsk: () => void;
  onCancel: () => void;
}

function TweaksComposer({
  draft,
  onDraftChange,
  onAsk,
  onCancel,
}: TweaksComposerProps): preact.JSX.Element {
  return (
    <div class="tweaks-composer">
      <label>Ask for tweaks</label>
      <textarea
        autofocus
        value={draft}
        placeholder="Optional: describe the feel you want (e.g. more editorial)."
        onInput={(ev) =>
          onDraftChange((ev.target as HTMLTextAreaElement).value)
        }
        onKeyDown={(ev) => {
          if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) {
            onAsk();
          } else if (ev.key === "Escape") {
            onCancel();
          }
        }}
      />
      <div class="row">
        <button class="dock-btn" onClick={onCancel}>
          Cancel
        </button>
        <button class="dock-btn primary" onClick={onAsk}>
          Ask
        </button>
      </div>
    </div>
  );
}

interface TweaksPanelViewProps {
  panel: TweaksPanel;
  selections: Selections;
  onControlChange: (control: TweakControl, value: string) => void;
  onReset: () => void;
  onClose: () => void;
}

function TweaksPanelView({
  panel,
  selections,
  onControlChange,
  onReset,
  onClose,
}: TweaksPanelViewProps): preact.JSX.Element {
  return (
    <div class="tweaks-section">
      <div class="tweaks-header">
        <span class="tweaks-title">Tweaks</span>
        <button class="dock-btn" onClick={onReset}>Reset</button>
        <button class="dock-btn" onClick={onClose}>Close</button>
      </div>
      {panel.rationale && (
        <div class="tweaks-rationale">{panel.rationale}</div>
      )}
      {panel.controls.map((control) => {
        const value = selections[control.id] ?? defaultSelectionFor(control);
        return (
          <ControlView
            key={control.id}
            control={control}
            value={value}
            onChange={(v) => onControlChange(control, v)}
          />
        );
      })}
    </div>
  );
}

interface ControlViewProps {
  control: TweakControl;
  value: string;
  onChange: (v: string) => void;
}

function ControlView({
  control,
  value,
  onChange,
}: ControlViewProps): preact.JSX.Element {
  return (
    <div class="tweaks-control">
      <label class="tweaks-control-label">{control.label}</label>
      {control.description && (
        <div class="tweaks-control-desc">{control.description}</div>
      )}
      {renderControl(control, value, onChange)}
    </div>
  );
}

function renderControl(
  control: TweakControl,
  value: string,
  onChange: (v: string) => void,
): preact.JSX.Element {
  switch (control.type) {
    case "stops":
      return (
        <div class="chip-row">
          {control.stops.map((stop) => (
            <button
              key={stop.id}
              class={`chip${value === stop.id ? " on" : ""}`}
              onClick={() => onChange(stop.id)}
            >
              {stop.label}
            </button>
          ))}
        </div>
      );
    case "slider": {
      const num = Number.parseFloat(value);
      const display = Number.isFinite(num) ? num : control.defaultValue;
      return (
        <div class="tweaks-slider">
          <input
            type="range"
            min={control.min}
            max={control.max}
            step={control.step}
            value={String(display)}
            onInput={(ev) =>
              onChange((ev.target as HTMLInputElement).value)
            }
          />
          <span class="tweaks-slider-value">
            {display}
            {control.unit ?? ""}
          </span>
        </div>
      );
    }
    case "toggle": {
      const on = value === "true";
      return (
        <label class="tweaks-toggle">
          <input
            type="checkbox"
            checked={on}
            onChange={(ev) =>
              onChange((ev.target as HTMLInputElement).checked ? "true" : "false")
            }
          />
          <span>{on ? "On" : "Off"}</span>
        </label>
      );
    }
    case "color":
      return (
        <div class="tweaks-color">
          <input
            type="color"
            value={value}
            onInput={(ev) =>
              onChange((ev.target as HTMLInputElement).value)
            }
          />
          <span class="tweaks-color-value">{value}</span>
        </div>
      );
  }
}

export function mountApp(shadowRoot: ShadowRoot): () => void {
  const host = document.createElement("div");
  shadowRoot.appendChild(host);
  render(<App />, host);
  return (): void => {
    render(null, host);
    host.remove();
  };
}
