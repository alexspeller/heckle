import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { log } from "../util/logger.js";
import type { ChatPayload } from "./chat-store.js";

/**
 * On-disk persistence for the chat store. Per-project: each MCP subprocess
 * resolves its cache path from the cwd Claude Code spawned it in, so chats
 * from different projects never get mixed.
 *
 * File layout:
 *   ~/.cache/heckle/projects/<sha1(cwd)[0:12]>/chat-store.json
 *
 * On load: returns an array of [requestId, entry] pairs in original FIFO
 * order. Caller (chat-store) re-`put`s them so eviction policy applies.
 *
 * On save: write atomically (tempfile + rename) so a crash mid-write
 * doesn't corrupt the file.
 *
 * Saves are debounced 250ms — repeated put/delete bursts collapse into
 * one disk write.
 */

const SCHEMA_VERSION = 1;
const SAVE_DEBOUNCE_MS = 250;

interface SerializedEntry {
  requestId: string;
  sessionId: string;
  payload: ChatPayload | null;
}

interface SerializedFile {
  v: number;
  entries: SerializedEntry[];
}

let cacheFilePath: string | null = null;
let pendingTimer: NodeJS.Timeout | null = null;
let pendingSave: (() => SerializedEntry[]) | null = null;

function resolvePath(): string {
  if (cacheFilePath) return cacheFilePath;
  const cwd = process.cwd();
  const hash = createHash("sha1").update(cwd).digest("hex").slice(0, 12);
  cacheFilePath = join(
    homedir(),
    ".cache",
    "heckle",
    "projects",
    hash,
    "chat-store.json",
  );
  return cacheFilePath;
}

export async function loadFromDisk(): Promise<SerializedEntry[]> {
  const path = resolvePath();
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") {
      log.debug("no chat cache file yet", { path });
      return [];
    }
    log.warn("failed to read chat cache", { path, err: String(err) });
    return [];
  }
  try {
    const parsed = JSON.parse(raw) as SerializedFile;
    if (parsed.v !== SCHEMA_VERSION) {
      log.warn("chat cache schema mismatch — discarding", {
        expected: SCHEMA_VERSION,
        got: parsed.v,
      });
      return [];
    }
    log.info("loaded chat cache", {
      path,
      entries: parsed.entries.length,
    });
    return parsed.entries;
  } catch (err) {
    log.warn("failed to parse chat cache — discarding", {
      err: String(err),
    });
    return [];
  }
}

/**
 * Schedule a debounced save. The `serialize` callback is invoked at flush
 * time and must return the current FIFO-ordered entries; it's lazy so we
 * don't capture stale state if multiple put/deletes happen in the
 * debounce window.
 */
export function scheduleSave(serialize: () => SerializedEntry[]): void {
  pendingSave = serialize;
  if (pendingTimer) return; // already scheduled
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    const fn = pendingSave;
    pendingSave = null;
    if (fn) void writeNow(fn());
  }, SAVE_DEBOUNCE_MS);
}

/**
 * Flush any pending save synchronously-ish (returns the in-flight write
 * promise). Useful on shutdown.
 */
export async function flush(): Promise<void> {
  if (!pendingTimer || !pendingSave) return;
  clearTimeout(pendingTimer);
  pendingTimer = null;
  const fn = pendingSave;
  pendingSave = null;
  await writeNow(fn());
}

async function writeNow(entries: SerializedEntry[]): Promise<void> {
  const path = resolvePath();
  try {
    await mkdir(dirname(path), { recursive: true });
    const body = JSON.stringify({ v: SCHEMA_VERSION, entries });
    const tmp = `${path}.${process.pid}.tmp`;
    await writeFile(tmp, body, "utf8");
    await rename(tmp, path);
    log.debug("chat cache saved", {
      path,
      entries: entries.length,
      bytes: body.length,
    });
  } catch (err) {
    log.warn("chat cache save failed", { err: String(err) });
  }
}
