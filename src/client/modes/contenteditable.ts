/**
 * Contenteditable mode: temporarily make a selected element's text editable
 * with `plaintext-only` (so pastes can't smuggle HTML), capture the diff on
 * blur, then restore the attribute.
 */
import type { TextEdit } from "../../shared/types.js";
import { newId } from "../util/ids.js";
import { stableSelector, xpathOf } from "../selector.js";

export interface ContentEditableCallbacks {
  onEdit: (edit: TextEdit, el: Element) => void;
}

export class ContentEditableController {
  private target: Element | null = null;
  private before = "";
  private hadAttr = false;
  private prevAttr: string | null = null;

  constructor(private readonly cb: ContentEditableCallbacks) {}

  start(el: Element): void {
    this.stop();
    this.target = el;
    this.before = el.textContent ?? "";
    this.hadAttr = el.hasAttribute("contenteditable");
    this.prevAttr = el.getAttribute("contenteditable");
    el.setAttribute("contenteditable", "plaintext-only");
    (el as HTMLElement).focus();
    (el as HTMLElement).addEventListener("blur", this.onBlur, {
      once: true,
    });
  }

  private onBlur = (): void => {
    const el = this.target;
    this.target = null;
    if (!el) return;
    const after = el.textContent ?? "";
    // Restore original attribute state.
    if (this.hadAttr && this.prevAttr !== null) {
      el.setAttribute("contenteditable", this.prevAttr);
    } else {
      el.removeAttribute("contenteditable");
    }
    if (after === this.before) return;
    const edit: TextEdit = {
      id: newId(),
      kind: "text_edit",
      createdAt: new Date().toISOString(),
      selector: stableSelector(el),
      xpath: xpathOf(el),
      before: this.before,
      after,
    };
    this.cb.onEdit(edit, el);
  };

  stop(): void {
    if (!this.target) return;
    this.target.removeEventListener("blur", this.onBlur);
    this.target = null;
  }
}
