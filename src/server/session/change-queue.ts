import type { Change, CssPropertyChange } from "../../shared/types.js";
import { newId } from "../util/ids.js";

/**
 * In-memory change queue for one session. Authoritative — the UI mirrors via
 * queue_snapshot but doesn't own state.
 *
 * CSS property changes fold: many observations of the same (selector,
 * property) tuple collapse into a single `CssPropertyChange` whose `.after`
 * advances with each poll and whose `.edits` counter increments.
 */
export class ChangeQueue {
  private items = new Map<string, Change>();
  private cssRowByKey = new Map<string, string>(); // `${selector}::${property}` -> change id

  size(): number {
    return this.items.size;
  }

  snapshot(): Change[] {
    return [...this.items.values()].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
  }

  add(change: Change): void {
    // Preserve a previously-set thumbnail on upsert — the client uses a
    // send-twice pattern (first message without thumb, second with), and we
    // also receive repeated add_change messages for the same (selector,
    // property) CSS pair that must retain the earliest thumb.
    const prev = this.items.get(change.id);
    if (prev?.thumbnailDataUrl && !change.thumbnailDataUrl) {
      this.items.set(change.id, { ...change, thumbnailDataUrl: prev.thumbnailDataUrl });
    } else {
      this.items.set(change.id, change);
    }
  }

  remove(id: string): boolean {
    const change = this.items.get(id);
    if (!change) return false;
    this.items.delete(id);
    if (change.kind === "css_property_change") {
      const key = `${change.selector}::${change.property}`;
      if (this.cssRowByKey.get(key) === id) {
        this.cssRowByKey.delete(key);
      }
    }
    return true;
  }

  clear(): Change[] {
    const all = this.snapshot();
    this.items.clear();
    this.cssRowByKey.clear();
    return all;
  }

  /**
   * Drop all rows associated with a tweaks panel. Called on client when a
   * panel is replaced/closed so stale selections don't ride along on the
   * next confirm.
   */
  removeByPanelId(panelId: string): void {
    for (const [id, change] of this.items) {
      if (change.kind === "tweak_applied" && change.panelId === panelId) {
        this.items.delete(id);
      }
    }
  }

  /**
   * Fold a computed-style delta into the queue. If we already have a row for
   * this (selector, property) tuple, update its `.after`, bump `.edits`.
   * Otherwise create a new `CssPropertyChange` with the captured `before`.
   *
   * `before` is the value at the moment we first observed this property on
   * this element — doesn't change across folds.
   */
  mergeCssPropertyChange(params: {
    selector: string;
    xpath: string;
    property: string;
    before: string;
    current: string;
  }): CssPropertyChange {
    const key = `${params.selector}::${params.property}`;
    const existingId = this.cssRowByKey.get(key);
    if (existingId) {
      const existing = this.items.get(existingId);
      if (existing && existing.kind === "css_property_change") {
        const updated: CssPropertyChange = {
          ...existing,
          after: params.current,
          edits: existing.edits + 1,
        };
        this.items.set(existingId, updated);
        return updated;
      }
      this.cssRowByKey.delete(key);
    }
    const id = newId();
    const fresh: CssPropertyChange = {
      id,
      kind: "css_property_change",
      createdAt: new Date().toISOString(),
      selector: params.selector,
      xpath: params.xpath,
      property: params.property,
      before: params.before,
      after: params.current,
      edits: 1,
    };
    this.items.set(id, fresh);
    this.cssRowByKey.set(key, id);
    return fresh;
  }

  /** Drop all CSS rows for a given selector (e.g., element deselected). */
  forgetSelector(selector: string): void {
    for (const [key, id] of this.cssRowByKey) {
      if (key.startsWith(`${selector}::`)) {
        this.cssRowByKey.delete(key);
        this.items.delete(id);
      }
    }
  }
}
