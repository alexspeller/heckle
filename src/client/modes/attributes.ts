/**
 * Selection-gated attribute observer. When you point this at a specific
 * element, it reports class/attribute mutations with a 300ms sticky debounce
 * that drops mutations reverting within the window (framework re-render
 * flip-back noise).
 */

import type { AttributeTweak } from "../../shared/types.js";
import { newId } from "../util/ids.js";
import { stableSelector, xpathOf } from "../selector.js";

export interface AttributeObserverCallbacks {
  onTweak: (tweak: AttributeTweak, el: Element) => void;
}

interface Pending {
  attribute: string;
  before: string | null;
  /** Scheduled commit time; if the attr reverts to `before` first, drop. */
  timer: number;
}

const DEBOUNCE_MS = 300;

export class SelectedAttrWatcher {
  private obs: MutationObserver | null = null;
  private el: Element | null = null;
  private pending = new Map<string, Pending>();

  constructor(private readonly cb: AttributeObserverCallbacks) {}

  watch(el: Element): void {
    this.unwatch();
    this.el = el;
    this.obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type !== "attributes" || !m.attributeName) continue;
        this.onAttrChange(m.attributeName, m.oldValue);
      }
    });
    this.obs.observe(el, {
      attributes: true,
      attributeOldValue: true,
    });
  }

  unwatch(): void {
    this.obs?.disconnect();
    this.obs = null;
    this.el = null;
    for (const p of this.pending.values()) clearTimeout(p.timer);
    this.pending.clear();
  }

  private onAttrChange(attr: string, oldValue: string | null): void {
    if (!this.el) return;
    const el = this.el;
    const current = el.getAttribute(attr);

    const pending = this.pending.get(attr);
    if (pending) {
      // If the value reverted within debounce window, drop the commit.
      if (current === pending.before) {
        clearTimeout(pending.timer);
        this.pending.delete(attr);
        return;
      }
      // Value moved again; keep `before` anchor but reset timer.
      clearTimeout(pending.timer);
      pending.timer = window.setTimeout(() => {
        this.commit(attr, pending.before);
      }, DEBOUNCE_MS);
      return;
    }

    const timer = window.setTimeout(() => {
      this.commit(attr, oldValue);
    }, DEBOUNCE_MS);
    this.pending.set(attr, { attribute: attr, before: oldValue, timer });
  }

  private commit(attr: string, before: string | null): void {
    if (!this.el) return;
    const el = this.el;
    const after = el.getAttribute(attr);
    this.pending.delete(attr);
    if (before === after) return;
    const tweak: AttributeTweak = {
      id: newId(),
      kind: "attribute_tweak",
      createdAt: new Date().toISOString(),
      selector: stableSelector(el),
      xpath: xpathOf(el),
      attribute: attr,
      before,
      after,
    };
    this.cb.onTweak(tweak, el);
  }
}
