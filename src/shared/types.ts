/**
 * Domain types shared between server and client.
 *
 * The `Change` union is the central vocabulary — these are the items that
 * accumulate in the queue and get emitted over the channel on confirm.
 */

export interface Viewport {
  width: number;
  height: number;
  devicePixelRatio: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ChangeKind =
  | "css_property_change"
  | "click_annotation"
  | "text_edit"
  | "attribute_tweak"
  | "tweak_applied";

export interface ChangeBase {
  id: string;
  kind: ChangeKind;
  createdAt: string;
  note?: string;
  /**
   * Optional inline PNG data URL of the element this change refers to,
   * captured by the client at change-creation time. Rendered in the dock so
   * the user can identify changes at a glance.
   */
  thumbnailDataUrl?: string;
}

/**
 * A computed-style delta on a user-selected element. Captured by polling
 * `window.getComputedStyle()` while the user is editing in the DevTools
 * Styles pane (or anywhere else that affects computed styles).
 *
 * One row per (element selector, property). Multiple edits to the same
 * property on the same element fold: `.after` advances, `.edits` increments.
 */
export interface CssPropertyChange extends ChangeBase {
  kind: "css_property_change";
  selector: string;
  xpath: string;
  property: string;
  before: string;
  after: string;
  /** Number of times we've observed this property change since queue start. */
  edits: number;
}

export interface ClickAnnotation extends ChangeBase {
  kind: "click_annotation";
  selector: string;
  xpath: string;
  rect: Rect;
  textExcerpt: string;
  elementOuterHtml: string;
}

export interface TextEdit extends ChangeBase {
  kind: "text_edit";
  selector: string;
  xpath: string;
  before: string;
  after: string;
}

export interface AttributeTweak extends ChangeBase {
  kind: "attribute_tweak";
  selector: string;
  xpath: string;
  attribute: string;
  before: string | null;
  after: string | null;
}

/**
 * A user-accepted selection on one control of a tweaks panel the agent
 * designed. Carries the resolved CSS patches so the agent can map them
 * back to source without re-deriving them from the original panel spec.
 */
export interface TweakApplied extends ChangeBase {
  kind: "tweak_applied";
  panelId: string;
  controlId: string;
  controlLabel: string;
  controlType: TweakControl["type"];
  /** Serialized user pick: stopId | slider number | "true"/"false" | css color. */
  value: string;
  patches: TweakPatch[];
  /** Echo of the user's original prompt for this panel, for agent context. */
  prompt?: string;
  /** Echo of the agent's rationale, for agent context. */
  rationale?: string;
}

export type Change =
  | CssPropertyChange
  | ClickAnnotation
  | TextEdit
  | AttributeTweak
  | TweakApplied;

export interface ConfirmPayload {
  version: 1;
  sessionId: string;
  targetUrl: string;
  viewport: Viewport;
  userAgent: string;
  timestamp: string;
  changes: Change[];
}

// ---------- Tweaks panel ----------

export interface TweakPatch {
  /** CSS selector into the host page. */
  selector: string;
  /** Kebab-case CSS property (may be a `--custom-property`). */
  property: string;
  /** CSS value. */
  value: string;
}

interface TweakControlBase {
  id: string;
  label: string;
  description?: string;
}

export interface TweakControlStops extends TweakControlBase {
  type: "stops";
  stops: { id: string; label: string; patches: TweakPatch[] }[];
  defaultStopId: string;
}

export interface TweakControlSliderVar {
  /** CSS custom property name — must start with `--`. */
  name: string;
  /** Value at `min`. Numeric with optional unit (e.g. "0.7" or "8px"). */
  fromValue: string;
  /** Value at `max`. Must match the shape of `fromValue`. */
  toValue: string;
}

export interface TweakControlSlider extends TweakControlBase {
  type: "slider";
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  unit?: string;
  vars: TweakControlSliderVar[];
  patches: TweakPatch[];
}

export interface TweakControlToggle extends TweakControlBase {
  type: "toggle";
  defaultOn: boolean;
  onPatches: TweakPatch[];
  offPatches: TweakPatch[];
}

export interface TweakControlColorPatch {
  selector: string;
  property: string;
  /** Template with `{value}` placeholder for the picked color. */
  valueTemplate: string;
}

export interface TweakControlColor extends TweakControlBase {
  type: "color";
  defaultValue: string;
  patches: TweakControlColorPatch[];
}

export type TweakControl =
  | TweakControlStops
  | TweakControlSlider
  | TweakControlToggle
  | TweakControlColor;

export interface TweaksPanel {
  /** Equal to the requestId the agent received. */
  id: string;
  /** Echo of the user's prompt, or empty. */
  prompt?: string;
  /** Short framing from the agent shown above the controls. */
  rationale?: string;
  /** 2 or 3 controls. */
  controls: TweakControl[];
}
