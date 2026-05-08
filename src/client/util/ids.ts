/**
 * Lightweight random id for client-originated changes. Good enough for UI
 * uniqueness; server accepts whatever the client sends.
 *
 * Avoids pulling in nanoid for a <50-line client bundle.
 */
export function newId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let s = "";
  for (const b of bytes) s += b.toString(36).padStart(2, "0");
  return s;
}
