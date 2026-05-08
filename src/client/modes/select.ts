/**
 * Click-to-select mode: while active, mouse hover highlights elements and
 * clicking picks one. Uses capture-phase listeners and preventDefault +
 * stopImmediatePropagation to keep page click handlers from firing.
 *
 * Open shadow roots are pierced via event.composedPath()[0]; closed roots
 * aren't reachable (spec).
 */

export interface SelectController {
  setEnabled(on: boolean): void;
  destroy(): void;
}

export interface SelectCallbacks {
  onHover: (el: Element | null) => void;
  onPick: (el: Element) => void;
}

export function installSelect(
  rootNode: Node,
  callbacks: SelectCallbacks,
): SelectController {
  let enabled = false;

  const isOurs = (el: EventTarget | null): boolean => {
    // Ignore events originating inside our own shadow host.
    if (!(el instanceof Node)) return false;
    let n: Node | null = el;
    while (n) {
      if (n === rootNode) return true;
      // Traverse composed path including shadow hosts
      n = (n as Node & { parentNode: Node | null; host?: Node }).host ??
        n.parentNode;
    }
    return false;
  };

  const resolveTarget = (ev: Event): Element | null => {
    const path = ev.composedPath();
    // For events inside our closed Shadow DOM, composedPath starts at the
    // host div (everything inside the shadow is hidden). If the first
    // element in the path is ours, the event originated inside our UI —
    // bail entirely so the dock stays clickable. Don't walk up to find a
    // non-ours ancestor: that would treat clicks on dock buttons as picks
    // of <body>.
    for (const n of path) {
      if (n instanceof Element) {
        return isOurs(n) ? null : n;
      }
    }
    return null;
  };

  const onMove = (ev: PointerEvent): void => {
    if (!enabled) return;
    const el = resolveTarget(ev);
    callbacks.onHover(el);
  };

  const onClick = (ev: MouseEvent): void => {
    if (!enabled) return;
    const el = resolveTarget(ev);
    if (!el) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    callbacks.onPick(el);
  };

  // Use capture so we see events before the page does.
  document.addEventListener("pointermove", onMove, true);
  document.addEventListener("click", onClick, true);

  return {
    setEnabled(on: boolean): void {
      enabled = on;
      if (!on) callbacks.onHover(null);
    },
    destroy(): void {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("click", onClick, true);
    },
  };
}
