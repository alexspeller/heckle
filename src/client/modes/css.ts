/**
 * Selection-gated computed-style observer (client-side, runs in-page).
 *
 * The user picks an element in our dock; we snapshot its full computed-style
 * map. While edit mode is on, we poll every 400ms via window.getComputedStyle
 * and emit deltas. Catches DevTools Styles-pane edits, page-JS CSSOM edits,
 * and anything else that mutates the element's rendered style.
 *
 * Cascade dedup: when a single source-level change fires many derived
 * property changes (e.g. `color: red -> green` cascades through
 * border-*-color, text-decoration-color, caret-color, etc., all of which
 * default to currentColor), we collapse the derivatives. The "primary"
 * property is the one whose new value is unique among the changed set in
 * this tick — derivatives all share that value.
 */

import type { CssPropertyChange } from "../../shared/types.js";
import { newId } from "../util/ids.js";
import { stableSelector, xpathOf } from "../selector.js";

export interface CssWatcherCallbacks {
  onChange: (change: CssPropertyChange, el: Element) => void;
}

interface Tracked {
  el: Element;
  selector: string;
  xpath: string;
  baseline: Map<string, string>;
  current: Map<string, string>;
}

const POLL_INTERVAL_MS = 400;

export class ComputedStyleObserver {
  private tracked = new Map<string, Tracked>(); // selector -> Tracked
  private timer: number | null = null;
  private polling = false;

  constructor(private readonly cb: CssWatcherCallbacks) {}

  setPolling(on: boolean): void {
    if (on && !this.polling) {
      this.polling = true;
      this.timer = window.setInterval(() => this.tick(), POLL_INTERVAL_MS);
    } else if (!on && this.polling) {
      this.polling = false;
      if (this.timer !== null) {
        window.clearInterval(this.timer);
        this.timer = null;
      }
    }
  }

  watch(el: Element): void {
    const selector = stableSelector(el);
    if (this.tracked.has(selector)) return;
    const map = readComputedStyle(el);
    if (!map) return;
    this.tracked.set(selector, {
      el,
      selector,
      xpath: xpathOf(el),
      baseline: new Map(map),
      current: new Map(map),
    });
  }

  unwatchSelector(selector: string): void {
    this.tracked.delete(selector);
  }

  reset(): void {
    this.setPolling(false);
    this.tracked.clear();
  }

  private tick(): void {
    for (const t of this.tracked.values()) {
      const map = readComputedStyle(t.el);
      if (!map) continue;
      const deltas: Array<{ prop: string; before: string; after: string }> = [];
      for (const [prop, val] of map) {
        const prev = t.current.get(prop);
        if (prev === undefined) {
          // New computed property; record without firing.
          t.baseline.set(prop, val);
          t.current.set(prop, val);
          continue;
        }
        if (prev === val) continue;
        const before = t.baseline.get(prop) ?? prev;
        deltas.push({ prop, before, after: val });
        t.current.set(prop, val);
      }
      if (deltas.length === 0) continue;
      const filtered = collapseCascade(deltas);
      for (const d of filtered) {
        const change: CssPropertyChange = {
          id: newId(),
          kind: "css_property_change",
          createdAt: new Date().toISOString(),
          selector: t.selector,
          xpath: t.xpath,
          property: d.prop,
          before: d.before,
          after: d.after,
          edits: 1,
        };
        this.cb.onChange(change, t.el);
      }
    }
  }
}

function readComputedStyle(el: Element): Map<string, string> | null {
  if (!el.isConnected) return null;
  const cs = window.getComputedStyle(el);
  const out = new Map<string, string>();
  for (let i = 0; i < cs.length; i += 1) {
    const name = cs.item(i);
    out.set(name, cs.getPropertyValue(name));
  }
  return out;
}

/**
 * If many properties on the same tick changed to the SAME new value, the
 * user almost certainly edited just one root property and the rest are
 * cascade derivatives (currentColor inheritors, etc.). Pick the shortest
 * property name as the canonical root and drop the others.
 *
 * Heuristic, not perfect: misses cases where two unrelated edits happened
 * in the same poll tick. For 400ms ticks with a human at the keyboard
 * this is rare.
 */
function collapseCascade(
  deltas: Array<{ prop: string; before: string; after: string }>,
): Array<{ prop: string; before: string; after: string }> {
  if (deltas.length <= 1) return deltas;
  const byAfter = new Map<string, typeof deltas>();
  for (const d of deltas) {
    const arr = byAfter.get(d.after);
    if (arr) {
      arr.push(d);
    } else {
      byAfter.set(d.after, [d]);
    }
  }
  const out: typeof deltas = [];
  for (const group of byAfter.values()) {
    if (group.length === 1) {
      out.push(group[0]!);
      continue;
    }
    // Pick shortest name (most likely the "primary" property like `color`,
    // not `border-block-end-color`). Tiebreaker: lexicographic.
    group.sort(
      (a, b) =>
        a.prop.length - b.prop.length || a.prop.localeCompare(b.prop),
    );
    out.push(group[0]!);
  }
  return out;
}
