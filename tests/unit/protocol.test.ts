import { describe, expect, it } from "vitest";
import {
  ToServerSchema,
  FromServerSchema,
  ChangeSchema,
  TweaksPanelSchema,
} from "../../src/shared/protocol.js";

describe("ChangeSchema", () => {
  it("accepts a click annotation", () => {
    const parsed = ChangeSchema.parse({
      id: "abc",
      kind: "click_annotation",
      createdAt: "2026-04-24T10:00:00.000Z",
      selector: "button.primary",
      xpath: "/html/body/button",
      rect: { x: 0, y: 0, width: 10, height: 10 },
      textExcerpt: "Save",
      elementOuterHtml: "<button>Save</button>",
    });
    expect(parsed.kind).toBe("click_annotation");
  });

  it("accepts a CSS property change", () => {
    const parsed = ChangeSchema.parse({
      id: "def",
      kind: "css_property_change",
      createdAt: "2026-04-24T10:00:00.000Z",
      selector: ".target",
      xpath: "/html/body/div",
      property: "color",
      before: "rgb(255, 0, 0)",
      after: "rgb(0, 128, 0)",
      edits: 1,
    });
    expect(parsed.kind).toBe("css_property_change");
  });

  it("accepts thumbnailDataUrl on a change", () => {
    const parsed = ChangeSchema.parse({
      id: "thumb",
      kind: "click_annotation",
      createdAt: "2026-04-24T10:00:00.000Z",
      selector: "a",
      xpath: "/a",
      rect: { x: 0, y: 0, width: 1, height: 1 },
      textExcerpt: "",
      elementOuterHtml: "<a/>",
      thumbnailDataUrl: "data:image/png;base64,iVBOR...",
    });
    expect(parsed.thumbnailDataUrl).toContain("data:image/png");
  });

  it("accepts a tweak_applied change", () => {
    const parsed = ChangeSchema.parse({
      id: "tweak:p1:c1",
      kind: "tweak_applied",
      createdAt: "2026-04-24T10:00:00.000Z",
      panelId: "p1",
      controlId: "c1",
      controlLabel: "Density",
      controlType: "stops",
      value: "compact",
      patches: [{ selector: ":root", property: "--density", value: "0.7" }],
    });
    expect(parsed.kind).toBe("tweak_applied");
  });

  it("rejects unknown kinds", () => {
    expect(() =>
      ChangeSchema.parse({
        id: "x",
        kind: "not_a_kind",
        createdAt: "2026-04-24T10:00:00.000Z",
      }),
    ).toThrow();
  });

  it("rejects missing required fields", () => {
    expect(() =>
      ChangeSchema.parse({
        id: "x",
        kind: "text_edit",
        createdAt: "2026-04-24T10:00:00.000Z",
        // missing selector, xpath, before, after
      }),
    ).toThrow();
  });
});

describe("ToServerSchema", () => {
  it("accepts hello with viewport", () => {
    const parsed = ToServerSchema.parse({
      t: "hello",
      viewport: { width: 1920, height: 1080, devicePixelRatio: 2 },
      userAgent: "Mozilla/5.0",
    });
    expect(parsed.t).toBe("hello");
  });

  it("accepts confirm", () => {
    const parsed = ToServerSchema.parse({ t: "confirm" });
    expect(parsed.t).toBe("confirm");
  });

  it("accepts request_tweaks", () => {
    const parsed = ToServerSchema.parse({
      t: "request_tweaks",
      requestId: "r1",
      prompt: "more editorial",
      screenshotDataUrl: "data:image/png;base64,abc",
      dom: "<html></html>",
      viewport: { width: 800, height: 600, devicePixelRatio: 1 },
      url: "http://localhost:3000/",
    });
    expect(parsed.t).toBe("request_tweaks");
  });

  it("accepts cancel_tweaks", () => {
    const parsed = ToServerSchema.parse({ t: "cancel_tweaks", requestId: "r1" });
    expect(parsed.t).toBe("cancel_tweaks");
  });

  it("rejects unknown t", () => {
    expect(() => ToServerSchema.parse({ t: "unknown" })).toThrow();
  });
});

describe("FromServerSchema", () => {
  it("accepts queue_snapshot with thumbnail", () => {
    const parsed = FromServerSchema.parse({
      t: "queue_snapshot",
      changes: [
        {
          id: "x",
          kind: "click_annotation",
          createdAt: "2026-04-24T10:00:00.000Z",
          selector: "a",
          xpath: "/a",
          rect: { x: 0, y: 0, width: 1, height: 1 },
          textExcerpt: "",
          elementOuterHtml: "<a/>",
          thumbnailDataUrl: "data:image/jpeg;base64,abc",
        },
      ],
    });
    expect(parsed.t).toBe("queue_snapshot");
  });

  it("accepts confirmed", () => {
    const parsed = FromServerSchema.parse({ t: "confirmed", emitted: 3 });
    expect(parsed.t).toBe("confirmed");
  });

  it("accepts tweaks_pending / tweaks_panel / tweaks_error", () => {
    expect(
      FromServerSchema.parse({ t: "tweaks_pending", requestId: "r1" }).t,
    ).toBe("tweaks_pending");
    expect(
      FromServerSchema.parse({
        t: "tweaks_panel",
        panel: {
          id: "p1",
          controls: [
            {
              id: "c1",
              label: "Density",
              type: "stops",
              defaultStopId: "cozy",
              stops: [
                {
                  id: "compact",
                  label: "Compact",
                  patches: [
                    { selector: ".card", property: "padding", value: "4px" },
                  ],
                },
                {
                  id: "cozy",
                  label: "Cozy",
                  patches: [
                    { selector: ".card", property: "padding", value: "12px" },
                  ],
                },
              ],
            },
            {
              id: "c2",
              label: "Mood",
              type: "stops",
              defaultStopId: "calm",
              stops: [
                {
                  id: "calm",
                  label: "Calm",
                  patches: [
                    { selector: "body", property: "font-family", value: "serif" },
                  ],
                },
                {
                  id: "sharp",
                  label: "Sharp",
                  patches: [
                    { selector: "body", property: "font-family", value: "monospace" },
                  ],
                },
              ],
            },
          ],
        },
      }).t,
    ).toBe("tweaks_panel");
    expect(
      FromServerSchema.parse({
        t: "tweaks_error",
        requestId: "r1",
        message: "nope",
      }).t,
    ).toBe("tweaks_error");
  });
});

describe("TweaksPanelSchema", () => {
  const baseStops = {
    id: "c",
    label: "L",
    type: "stops",
    defaultStopId: "a",
    stops: [
      { id: "a", label: "A", patches: [] },
      { id: "b", label: "B", patches: [] },
    ],
  };

  it("rejects panels with <2 controls", () => {
    expect(() =>
      TweaksPanelSchema.parse({ id: "p", controls: [baseStops] }),
    ).toThrow();
  });

  it("rejects panels with >3 controls", () => {
    expect(() =>
      TweaksPanelSchema.parse({
        id: "p",
        controls: [baseStops, baseStops, baseStops, baseStops],
      }),
    ).toThrow();
  });

  it("accepts a 2-control panel with a slider and vars", () => {
    const parsed = TweaksPanelSchema.parse({
      id: "p",
      controls: [
        baseStops,
        {
          id: "s",
          label: "S",
          type: "slider",
          min: 0,
          max: 10,
          step: 1,
          defaultValue: 5,
          vars: [{ name: "--foo", fromValue: "0px", toValue: "10px" }],
          patches: [],
        },
      ],
    });
    expect(parsed.controls).toHaveLength(2);
  });

  it("rejects slider vars with invalid CSS custom property names", () => {
    expect(() =>
      TweaksPanelSchema.parse({
        id: "p",
        controls: [
          baseStops,
          {
            id: "s",
            label: "S",
            type: "slider",
            min: 0,
            max: 10,
            step: 1,
            defaultValue: 5,
            vars: [{ name: "foo", fromValue: "0px", toValue: "10px" }],
            patches: [],
          },
        ],
      }),
    ).toThrow();
  });

  it("rejects stops controls with fewer than 2 stops", () => {
    expect(() =>
      TweaksPanelSchema.parse({
        id: "p",
        controls: [
          {
            id: "c",
            label: "L",
            type: "stops",
            defaultStopId: "a",
            stops: [{ id: "a", label: "A", patches: [] }],
          },
          baseStops,
        ],
      }),
    ).toThrow();
  });
});
