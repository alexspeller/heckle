/**
 * @vitest-environment happy-dom
 */
import { describe, expect, it } from "vitest";
import { stableSelector, xpathOf } from "../../src/client/selector.js";

describe("stableSelector", () => {
  it("prefers [data-testid]", () => {
    document.body.innerHTML =
      '<div><button data-testid="save" id="btn">Save</button></div>';
    const el = document.querySelector('[data-testid="save"]')!;
    expect(stableSelector(el)).toBe('[data-testid="save"]');
  });

  it("falls back to #id when testid absent and id is unique + escapable", () => {
    document.body.innerHTML = '<div><span id="mySpan">hi</span></div>';
    const el = document.querySelector("#mySpan")!;
    expect(stableSelector(el)).toBe("#mySpan");
  });

  it("falls back to nth-of-type when no stable hook exists", () => {
    document.body.innerHTML = "<div><p>a</p><p>b</p><p>c</p></div>";
    const el = document.querySelectorAll("p")[1]!;
    const sel = stableSelector(el);
    expect(document.querySelectorAll(sel).length).toBe(1);
    expect(document.querySelector(sel)).toBe(el);
  });

  it("uses [name] for unique form elements", () => {
    document.body.innerHTML =
      '<form><input name="email"/><input name="pwd" type="password"/></form>';
    const el = document.querySelector('input[name="pwd"]')!;
    expect(stableSelector(el)).toBe('[name="pwd"]');
  });
});

describe("xpathOf", () => {
  it("produces an xpath that indexes siblings of the same tag", () => {
    document.body.innerHTML = "<div><b>x</b><b>y</b></div>";
    const el = document.querySelectorAll("b")[1]!;
    const path = xpathOf(el);
    expect(path).toContain("b[2]");
  });
});
