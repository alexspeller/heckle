import { z } from "zod";

// ---------- Change schemas (mirror src/shared/types.ts) ----------

const RectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const ChangeBaseSchema = z.object({
  id: z.string().min(1),
  createdAt: z.string(),
  note: z.string().optional(),
  thumbnailDataUrl: z.string().optional(),
});

export const CssPropertyChangeSchema = ChangeBaseSchema.extend({
  kind: z.literal("css_property_change"),
  selector: z.string(),
  xpath: z.string(),
  property: z.string(),
  before: z.string(),
  after: z.string(),
  edits: z.number().int().nonnegative(),
});

export const ClickAnnotationSchema = ChangeBaseSchema.extend({
  kind: z.literal("click_annotation"),
  selector: z.string(),
  xpath: z.string(),
  rect: RectSchema,
  textExcerpt: z.string(),
  elementOuterHtml: z.string(),
});

export const TextEditSchema = ChangeBaseSchema.extend({
  kind: z.literal("text_edit"),
  selector: z.string(),
  xpath: z.string(),
  before: z.string(),
  after: z.string(),
});

export const AttributeTweakSchema = ChangeBaseSchema.extend({
  kind: z.literal("attribute_tweak"),
  selector: z.string(),
  xpath: z.string(),
  attribute: z.string(),
  before: z.string().nullable(),
  after: z.string().nullable(),
});

// ---------- Tweaks panel schemas ----------

export const TweakPatchSchema = z.object({
  selector: z.string().min(1),
  property: z.string().min(1),
  value: z.string(),
});

const TweakControlBaseSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  description: z.string().optional(),
});

const TweakControlStopsSchema = TweakControlBaseSchema.extend({
  type: z.literal("stops"),
  stops: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        patches: z.array(TweakPatchSchema),
      }),
    )
    .min(2)
    .max(6),
  defaultStopId: z.string().min(1),
});

const TweakControlSliderSchema = TweakControlBaseSchema.extend({
  type: z.literal("slider"),
  min: z.number(),
  max: z.number(),
  step: z.number().positive(),
  defaultValue: z.number(),
  unit: z.string().optional(),
  vars: z.array(
    z.object({
      name: z.string().regex(/^--[a-zA-Z_][a-zA-Z0-9_-]*$/),
      fromValue: z.string(),
      toValue: z.string(),
    }),
  ),
  patches: z.array(TweakPatchSchema),
});

const TweakControlToggleSchema = TweakControlBaseSchema.extend({
  type: z.literal("toggle"),
  defaultOn: z.boolean(),
  onPatches: z.array(TweakPatchSchema),
  offPatches: z.array(TweakPatchSchema),
});

const TweakControlColorSchema = TweakControlBaseSchema.extend({
  type: z.literal("color"),
  defaultValue: z.string().min(1),
  patches: z.array(
    z.object({
      selector: z.string().min(1),
      property: z.string().min(1),
      valueTemplate: z.string().min(1),
    }),
  ),
});

export const TweakControlSchema = z.discriminatedUnion("type", [
  TweakControlStopsSchema,
  TweakControlSliderSchema,
  TweakControlToggleSchema,
  TweakControlColorSchema,
]);

export const TweaksPanelSchema = z.object({
  id: z.string().min(1),
  prompt: z.string().optional(),
  rationale: z.string().optional(),
  controls: z.array(TweakControlSchema).min(2).max(3),
});

export const TweakAppliedSchema = ChangeBaseSchema.extend({
  kind: z.literal("tweak_applied"),
  panelId: z.string().min(1),
  controlId: z.string().min(1),
  controlLabel: z.string().min(1),
  controlType: z.enum(["stops", "slider", "toggle", "color"]),
  value: z.string(),
  patches: z.array(TweakPatchSchema),
  prompt: z.string().optional(),
  rationale: z.string().optional(),
});

export const ChangeSchema = z.discriminatedUnion("kind", [
  CssPropertyChangeSchema,
  ClickAnnotationSchema,
  TextEditSchema,
  AttributeTweakSchema,
  TweakAppliedSchema,
]);

// ---------- Viewport ----------

const ViewportSchema = z.object({
  width: z.number(),
  height: z.number(),
  devicePixelRatio: z.number(),
});

// ---------- UI → Server ----------

export const ToServerSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("hello"),
    viewport: ViewportSchema,
    userAgent: z.string(),
    url: z.string().optional(),
  }),
  z.object({
    t: z.literal("set_edit_mode"),
    on: z.boolean(),
  }),
  z.object({
    t: z.literal("select_element"),
    selector: z.string(),
    xpath: z.string(),
  }),
  z.object({
    t: z.literal("deselect_element"),
    selector: z.string(),
  }),
  z.object({
    t: z.literal("add_change"),
    change: ChangeSchema,
  }),
  z.object({
    t: z.literal("remove_change"),
    id: z.string(),
  }),
  z.object({
    t: z.literal("clear_changes"),
  }),
  z.object({
    t: z.literal("confirm"),
  }),
  z.object({
    t: z.literal("ping"),
  }),
  z.object({
    t: z.literal("request_tweaks"),
    requestId: z.string().min(1),
    prompt: z.string().optional(),
    screenshotDataUrl: z.string().min(1),
    dom: z.string().min(1),
    viewport: ViewportSchema,
    url: z.string(),
  }),
  z.object({
    t: z.literal("cancel_tweaks"),
    requestId: z.string().min(1),
  }),
  z.object({
    t: z.literal("chat_message"),
    requestId: z.string().min(1),
    content: z.string().min(1).max(8000),
    /** Last few turns of the chat for the agent's context. Capped client-side. */
    history: z
      .array(
        z.object({
          role: z.enum(["user", "assistant"]),
          content: z.string(),
        }),
      )
      .max(40),
    /** Full-page PNG data URL captured at send time. Empty string allowed if
     *  capture failed — Claude's tool response will skip the image block. */
    screenshotDataUrl: z.string().max(8 * 1024 * 1024),
    viewport: ViewportSchema,
    url: z.string(),
  }),
  z.object({
    t: z.literal("cancel_chat"),
    requestId: z.string().min(1),
  }),
]);

export type ToServer = z.infer<typeof ToServerSchema>;

// ---------- Server → UI ----------

export const FromServerSchema = z.discriminatedUnion("t", [
  z.object({
    t: z.literal("queue_snapshot"),
    changes: z.array(ChangeSchema),
  }),
  z.object({
    t: z.literal("status"),
    editMode: z.boolean(),
  }),
  z.object({
    t: z.literal("confirmed"),
    emitted: z.number().int().nonnegative(),
  }),
  z.object({
    t: z.literal("error"),
    message: z.string(),
  }),
  z.object({
    t: z.literal("pong"),
  }),
  z.object({
    t: z.literal("tweaks_pending"),
    requestId: z.string().min(1),
  }),
  z.object({
    t: z.literal("tweaks_panel"),
    panel: TweaksPanelSchema,
  }),
  z.object({
    t: z.literal("tweaks_error"),
    requestId: z.string().min(1),
    message: z.string(),
  }),
  z.object({
    t: z.literal("chat_pending"),
    requestId: z.string().min(1),
  }),
  z.object({
    t: z.literal("chat_reply"),
    requestId: z.string().min(1),
    content: z.string(),
  }),
  z.object({
    t: z.literal("chat_error"),
    requestId: z.string().min(1),
    message: z.string(),
  }),
]);

export type FromServer = z.infer<typeof FromServerSchema>;
