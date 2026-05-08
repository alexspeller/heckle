/**
 * Attach a beforeunload guard. `getQueueSize()` is called synchronously to
 * decide whether to fire the prompt. Returns an uninstall function.
 */
export function installBeforeUnload(
  getQueueSize: () => number,
): () => void {
  const handler = (ev: BeforeUnloadEvent): string | undefined => {
    if (getQueueSize() === 0) return undefined;
    // Modern browsers show a generic "Leave site?" string regardless of what
    // we return; older ones use returnValue. Both paths set here for safety.
    ev.preventDefault();
    const msg = "You have unsent heckle annotations.";
    ev.returnValue = msg;
    return msg;
  };
  window.addEventListener("beforeunload", handler);
  return (): void => window.removeEventListener("beforeunload", handler);
}
