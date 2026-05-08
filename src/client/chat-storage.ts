/**
 * localStorage-backed persistence for the dock's chat history.
 *
 * Scoped by `window.location.origin` so chats from one dev site don't appear in
 * other dev sites loaded in the same browser. Read on dock mount,
 * written on every state change (debounced 200ms).
 *
 * Cap by total bytes (~256KB) — well under localStorage's 5MB ceiling
 * even with the heckle dock running on multiple sites concurrently. We
 * trim oldest messages first if we exceed the cap.
 */

const KEY_PREFIX = "__heckle_chat:";
const MAX_BYTES = 256 * 1024;
const SAVE_DEBOUNCE_MS = 200;

export interface PersistedChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  /** Pending messages aren't persisted — see save(). */
  error?: string;
}

interface PersistedFile {
  v: 1;
  messages: PersistedChatMessage[];
}

function key(): string {
  return KEY_PREFIX + window.location.origin;
}

export function load(): PersistedChatMessage[] {
  try {
    const raw = window.localStorage.getItem(key());
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PersistedFile;
    if (parsed.v !== 1 || !Array.isArray(parsed.messages)) return [];
    return parsed.messages;
  } catch {
    return [];
  }
}

let saveTimer: number | null = null;
let pendingMessages: PersistedChatMessage[] | null = null;

export function save(messages: PersistedChatMessage[]): void {
  pendingMessages = messages;
  if (saveTimer !== null) return;
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    const m = pendingMessages;
    pendingMessages = null;
    if (m) writeNow(m);
  }, SAVE_DEBOUNCE_MS);
}

function writeNow(messages: PersistedChatMessage[]): void {
  try {
    let body = JSON.stringify({ v: 1, messages } satisfies PersistedFile);
    // If we're over budget, trim oldest messages until we fit.
    let m = messages;
    while (body.length > MAX_BYTES && m.length > 1) {
      m = m.slice(1);
      body = JSON.stringify({ v: 1, messages: m } satisfies PersistedFile);
    }
    window.localStorage.setItem(key(), body);
  } catch (err) {
    // Quota exceeded or storage disabled — drop silently. Chat still
    // works for the current session, just won't survive reload.
    console.warn("[heckle] chat history save failed", err);
  }
}

export function clear(): void {
  try {
    window.localStorage.removeItem(key());
  } catch {
    // ignore
  }
}
