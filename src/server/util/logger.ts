/**
 * Logs to stderr. stdout is reserved for the MCP stdio transport — anything
 * written there corrupts framing.
 */
type Level = "debug" | "info" | "warn" | "error";

const level: Level = (process.env["HECKLE_LOG_LEVEL"] as Level) ?? "info";
const order: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

function emit(lvl: Level, msg: string, meta?: unknown): void {
  if (order[lvl] < order[level]) return;
  const line =
    meta === undefined
      ? `[heckle] ${lvl} ${msg}`
      : `[heckle] ${lvl} ${msg} ${safeStringify(meta)}`;
  process.stderr.write(`${line}\n`);
}

function safeStringify(v: unknown): string {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

export const log = {
  debug: (msg: string, meta?: unknown) => emit("debug", msg, meta),
  info: (msg: string, meta?: unknown) => emit("info", msg, meta),
  warn: (msg: string, meta?: unknown) => emit("warn", msg, meta),
  error: (msg: string, meta?: unknown) => emit("error", msg, meta),
};
