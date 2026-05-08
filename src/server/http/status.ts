/**
 * Tracks whether THIS MCP subprocess owns the heckle HTTP+WS port. False when
 * another instance got there first (EADDRINUSE) and we're running as a
 * tools-only MCP. Set once at startup by `index.ts`.
 */
let _bound = false;
let _port = 0;

export function setHttpStatus(opts: { bound: boolean; port: number }): void {
  _bound = opts.bound;
  _port = opts.port;
}

export function isDockOwner(): boolean {
  return _bound;
}

export function ownerPort(): number {
  return _port;
}
