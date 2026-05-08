/**
 * Tweaks panel live-apply: given a panel and the user's current selections,
 * rebuild a `<style id="__heckle_tweaks">` block in document.head so the
 * adjustments preview on the page immediately.
 *
 * Also exports `resolvePatchesForValue` for building `TweakApplied` change
 * rows — each queued row must be self-contained (no reference to the panel
 * object), so the agent on the other end can map patches back to source
 * without knowing the original control spec.
 */

import type {
  TweakControl,
  TweakControlSlider,
  TweakPatch,
  TweaksPanel,
} from "../../shared/types.js";

const STYLE_ID = "__heckle_tweaks";

export type Selections = Record<string, string>;

export function defaultSelectionFor(control: TweakControl): string {
  switch (control.type) {
    case "stops":
      return control.defaultStopId;
    case "slider":
      return String(control.defaultValue);
    case "toggle":
      return control.defaultOn ? "true" : "false";
    case "color":
      return control.defaultValue;
  }
}

export function buildDefaultSelections(panel: TweaksPanel): Selections {
  const out: Selections = {};
  for (const c of panel.controls) out[c.id] = defaultSelectionFor(c);
  return out;
}

export function isDefaultValue(control: TweakControl, value: string): boolean {
  return value === defaultSelectionFor(control);
}

/**
 * Resolve the patches (selector/property/value triples) for one control at
 * a given value. Does NOT include CSS-var setters on :root — those are
 * emitted as top-level rules by `renderPanelCss`. For slider controls we
 * additionally generate patches on :root so the queued change row is
 * self-contained.
 */
export function resolvePatchesForValue(
  control: TweakControl,
  value: string,
): TweakPatch[] {
  switch (control.type) {
    case "stops": {
      const stop = control.stops.find((s) => s.id === value);
      return stop ? [...stop.patches] : [];
    }
    case "slider": {
      const n = Number.parseFloat(value);
      const pos = Number.isFinite(n) ? n : control.defaultValue;
      const varPatches = sliderVarPatches(control, pos);
      return [...varPatches, ...control.patches];
    }
    case "toggle": {
      const on = value === "true";
      return on ? [...control.onPatches] : [...control.offPatches];
    }
    case "color": {
      return control.patches.map((p) => ({
        selector: p.selector,
        property: p.property,
        value: p.valueTemplate.replaceAll("{value}", value),
      }));
    }
  }
}

function sliderVarPatches(
  control: TweakControlSlider,
  pos: number,
): TweakPatch[] {
  const t = slidertOf(control, pos);
  return control.vars.map((v) => ({
    selector: ":root",
    property: v.name,
    value: lerpValue(v.fromValue, v.toValue, t),
  }));
}

function slidertOf(control: TweakControlSlider, pos: number): number {
  const { min, max } = control;
  if (max === min) return 0;
  const t = (pos - min) / (max - min);
  if (t < 0) return 0;
  if (t > 1) return 1;
  return t;
}

/**
 * Numerically interpolate between two CSS values. If either side can't be
 * parsed as `<number><optional unit>`, fall back to a step function at
 * t=0.5 — correct enough for non-numeric pairs, avoids producing bogus
 * intermediate syntax.
 */
export function lerpValue(from: string, to: string, t: number): string {
  const a = parseNumericCss(from);
  const b = parseNumericCss(to);
  if (a && b && a.unit === b.unit) {
    const n = a.number + (b.number - a.number) * t;
    return `${round(n)}${a.unit}`;
  }
  return t < 0.5 ? from : to;
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function parseNumericCss(v: string): { number: number; unit: string } | null {
  const m = v.trim().match(/^(-?\d+(?:\.\d+)?)\s*([a-z%]*)$/i);
  if (!m) return null;
  const n = Number.parseFloat(m[1]!);
  if (!Number.isFinite(n)) return null;
  return { number: n, unit: m[2] ?? "" };
}

/**
 * Group patches by selector and emit a CSS rule per group. Each group is
 * deduped on property (last write wins) so two controls that fight over
 * `font-family` resolve predictably to the second control's value.
 */
export function patchesToCss(groups: TweakPatch[]): string {
  const bySelector = new Map<string, Map<string, string>>();
  for (const p of groups) {
    let inner = bySelector.get(p.selector);
    if (!inner) {
      inner = new Map();
      bySelector.set(p.selector, inner);
    }
    inner.set(p.property, p.value);
  }
  const rules: string[] = [];
  for (const [sel, decls] of bySelector) {
    const body = [...decls].map(([k, v]) => `  ${k}: ${v};`).join("\n");
    rules.push(`${sel} {\n${body}\n}`);
  }
  return rules.join("\n\n");
}

/**
 * Rebuild the <style id="__heckle_tweaks"> element in document.head from the
 * currently active panel and selections. Adds the element on first call.
 */
export function applyPanel(panel: TweaksPanel, selections: Selections): void {
  const all: TweakPatch[] = [];
  for (const control of panel.controls) {
    const value = selections[control.id] ?? defaultSelectionFor(control);
    all.push(...resolvePatchesForValue(control, value));
  }
  const css = patchesToCss(all);
  writeStyleBlock(css);
}

/** Remove the style block, reverting the page to its untweaked render. */
export function clearPanel(): void {
  const el = document.getElementById(STYLE_ID);
  el?.remove();
}

function writeStyleBlock(css: string): void {
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = css;
}
