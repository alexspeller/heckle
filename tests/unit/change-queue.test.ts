import { describe, expect, it } from "vitest";
import { ChangeQueue } from "../../src/server/session/change-queue.js";
import type { ClickAnnotation } from "../../src/shared/types.js";

function click(id: string, createdAt = "2026-04-24T10:00:00.000Z"): ClickAnnotation {
  return {
    id,
    kind: "click_annotation",
    createdAt,
    selector: `#${id}`,
    xpath: "/a",
    rect: { x: 0, y: 0, width: 1, height: 1 },
    textExcerpt: "",
    elementOuterHtml: "<a/>",
  };
}

describe("ChangeQueue", () => {
  it("add/remove/snapshot", () => {
    const q = new ChangeQueue();
    q.add(click("a", "2026-04-24T10:00:00.000Z"));
    q.add(click("b", "2026-04-24T10:00:01.000Z"));
    expect(q.size()).toBe(2);
    const snap = q.snapshot();
    expect(snap.map((c) => c.id)).toEqual(["a", "b"]);
    expect(q.remove("a")).toBe(true);
    expect(q.remove("a")).toBe(false);
    expect(q.size()).toBe(1);
  });

  it("clear returns all and empties", () => {
    const q = new ChangeQueue();
    q.add(click("a"));
    q.add(click("b"));
    const drained = q.clear();
    expect(drained.length).toBe(2);
    expect(q.size()).toBe(0);
  });

  it("CSS property merge folds multiple observations into one row", () => {
    const q = new ChangeQueue();
    const first = q.mergeCssPropertyChange({
      selector: ".target",
      xpath: "/html/body/div",
      property: "color",
      before: "rgb(255, 0, 0)",
      current: "rgb(0, 128, 0)",
    });
    expect(first.edits).toBe(1);
    expect(q.size()).toBe(1);

    const second = q.mergeCssPropertyChange({
      selector: ".target",
      xpath: "/html/body/div",
      property: "color",
      before: "rgb(255, 0, 0)", // baseline doesn't matter on subsequent folds
      current: "rgb(0, 0, 255)",
    });
    expect(second.edits).toBe(2);
    expect(second.after).toBe("rgb(0, 0, 255)");
    expect(second.before).toBe("rgb(255, 0, 0)"); // baseline preserved
    expect(second.id).toBe(first.id);
    expect(q.size()).toBe(1);
  });

  it("different properties on same element get separate rows", () => {
    const q = new ChangeQueue();
    q.mergeCssPropertyChange({
      selector: ".t",
      xpath: "/a",
      property: "color",
      before: "red",
      current: "green",
    });
    q.mergeCssPropertyChange({
      selector: ".t",
      xpath: "/a",
      property: "background-color",
      before: "white",
      current: "black",
    });
    expect(q.size()).toBe(2);
  });

  it("same property on different selectors get separate rows", () => {
    const q = new ChangeQueue();
    q.mergeCssPropertyChange({
      selector: ".a",
      xpath: "/a",
      property: "color",
      before: "red",
      current: "green",
    });
    q.mergeCssPropertyChange({
      selector: ".b",
      xpath: "/b",
      property: "color",
      before: "red",
      current: "blue",
    });
    expect(q.size()).toBe(2);
  });

  it("removing a CSS row frees its (selector,property) slot", () => {
    const q = new ChangeQueue();
    const first = q.mergeCssPropertyChange({
      selector: ".t",
      xpath: "/a",
      property: "color",
      before: "red",
      current: "green",
    });
    q.remove(first.id);
    const second = q.mergeCssPropertyChange({
      selector: ".t",
      xpath: "/a",
      property: "color",
      before: "red",
      current: "blue",
    });
    expect(second.id).not.toBe(first.id);
    expect(second.edits).toBe(1);
  });

  it("forgetSelector drops all rows for that selector", () => {
    const q = new ChangeQueue();
    q.mergeCssPropertyChange({
      selector: ".t",
      xpath: "/a",
      property: "color",
      before: "r",
      current: "g",
    });
    q.mergeCssPropertyChange({
      selector: ".t",
      xpath: "/a",
      property: "margin",
      before: "0",
      current: "10px",
    });
    q.mergeCssPropertyChange({
      selector: ".other",
      xpath: "/b",
      property: "color",
      before: "r",
      current: "b",
    });
    expect(q.size()).toBe(3);
    q.forgetSelector(".t");
    expect(q.size()).toBe(1);
    expect(q.snapshot()[0]!.kind === "css_property_change" && q.snapshot()[0]!.selector).toBe(".other");
  });
});
