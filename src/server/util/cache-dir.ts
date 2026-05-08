import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { log } from "./logger.js";

const ROOT = join(homedir(), ".cache", "heckle");
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function cacheRoot(): string {
  return ROOT;
}

export function sessionDir(sessionId: string): string {
  return join(ROOT, sessionId);
}

export async function ensureSessionDir(sessionId: string): Promise<string> {
  const dir = sessionDir(sessionId);
  await mkdir(dir, { recursive: true });
  return dir;
}

/**
 * Drop session directories older than MAX_AGE_MS. Called on server startup
 * so long-abandoned sessions don't accumulate forever.
 */
export async function sweepStale(): Promise<void> {
  let entries: string[];
  try {
    entries = await readdir(ROOT);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  const now = Date.now();
  for (const entry of entries) {
    const dir = join(ROOT, entry);
    try {
      const s = await stat(dir);
      if (!s.isDirectory()) continue;
      if (now - s.mtimeMs > MAX_AGE_MS) {
        await rm(dir, { recursive: true, force: true });
        log.debug("swept stale session dir", { dir });
      }
    } catch (err) {
      log.warn("sweep stat failed", { dir, err: String(err) });
    }
  }
}
