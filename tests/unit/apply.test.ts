// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
  applyPanel,
  buildDefaultSelections,
  clearPanel,
  defaultSelectionFor,
  isDefaultValue,
  lerpValue,
  resolvePatchesForValue,
} from "../../src/client/tweaks/apply.js";
import type {
  TweakControl,
  TweaksPanel,
} from "../../src/shared/types.js";

function stops(): TweakControl {
  return {
    id: "density",
    label: "Density",
    type: "stops",
    defaultStopId: "cozy",
    stops: [
      {
        id: "compact",
        label: "Compact",
        patches: [
          { selector: ".card", property: "padding", value: "4px" },
          { selector: ".card", property: "font-size", value: "13px" },
        ],
      },
      {
        id: "cozy",
        label: "Cozy",
        patches: [
          { selector: ".card", property: "padding", value: "12px" },
          { selector: ".card", property: "font-size", value: "14px" },
        ],
      },
    ],
  };
}

function slider(): TweakControl {
  return {
    id: "weight",
    label: "Weight",
    type: "slider",
    min: 0,
    max: 1,
    step: 0.1,
    defaultValue: 0.5,
    vars: [
      { name: "--w", fromValue: "0px", toValue: "10px" },
    ],
    patches: [
      { selector: ".thing", property: "padding", value: "var(--w)" },
    ],
  };
}

function toggle(): TweakControl {
  return {
    id: "shadow",
    label: "Shadow",
    type: "toggle",
    defaultOn: false,
    onPatches: [
      { selector: ".card", property: "box-shadow", value: "0 4px 12px #0002" },
    ],
    offPatches: [
      { selector: ".card", property: "box-shadow", value: "none" },
    ],
  };
}

function color(): TweakControl {
  return {
    id: "accent",
    label: "Accent",
    type: "color",
    defaultValue: "#0b69ff",
    patches: [
      { selector: ".btn", property: "background", valueTemplate: "{value}" },
      {
        selector: ".btn",
        property: "box-shadow",
        valueTemplate: "0 0 0 1px {value}",
      },
    ],
  };
}

afterEach(() => {
  clearPanel();
});

describe("defaultSelectionFor", () => {
  it("returns the defaultStopId for stops", () => {
    expect(defaultSelectionFor(stops())).toBe("cozy");
  });
  it("returns defaultValue as string for slider", () => {
    expect(defaultSelectionFor(slider())).toBe("0.5");
  });
  it("returns the toggle's defaultOn as boolean-string", () => {
    expect(defaultSelectionFor(toggle())).toBe("false");
  });
  it("returns the color's default", () => {
    expect(defaultSelectionFor(color())).toBe("#0b69ff");
  });
});

describe("isDefaultValue", () => {
  it("flags the default for stops", () => {
    expect(isDefaultValue(stops(), "cozy")).toBe(true);
    expect(isDefaultValue(stops(), "compact")).toBe(false);
  });
});

describe("resolvePatchesForValue", () => {
  it("returns the picked stop's patches", () => {
    const patches = resolvePatchesForValue(stops(), "compact");
    expect(patches.map((p) => p.value)).toEqual(["4px", "13px"]);
  });

  it("maps slider position to :root var patches + static patches", () => {
    const patches = resolvePatchesForValue(slider(), "0.7");
    // 0.7 → t=0.7 over range 0..1 → lerp(0px, 10px, 0.7) = 7px
    expect(patches).toEqual([
      { selector: ":root", property: "--w", value: "7px" },
      { selector: ".thing", property: "padding", value: "var(--w)" },
    ]);
  });

  it("picks on/off patches for toggle", () => {
    expect(resolvePatchesForValue(toggle(), "true")[0]?.value).toContain("0 4px");
    expect(resolvePatchesForValue(toggle(), "false")[0]?.value).toBe("none");
  });

  it("substitutes {value} in color valueTemplates", () => {
    const patches = resolvePatchesForValue(color(), "#ff00aa");
    expect(patches[0]).toEqual({
      selector: ".btn",
      property: "background",
      value: "#ff00aa",
    });
    expect(patches[1]?.value).toBe("0 0 0 1px #ff00aa");
  });
});

describe("lerpValue", () => {
  it("interpolates numeric-with-unit values", () => {
    expect(lerpValue("0px", "10px", 0.5)).toBe("5px");
    expect(lerpValue("0.5", "1.5", 0.25)).toBe("0.75");
  });
  it("falls back to a step function for non-numeric values", () => {
    expect(lerpValue("red", "blue", 0.25)).toBe("red");
    expect(lerpValue("red", "blue", 0.75)).toBe("blue");
  });
});

describe("applyPanel / clearPanel", () => {
  const panel: TweaksPanel = {
    id: "p1",
    controls: [stops(), toggle()],
  };

  it("writes a style block combining all active control patches", () => {
    const selections = buildDefaultSelections(panel);
    selections["density"] = "compact";
    applyPanel(panel, selections);
    const el = document.getElementById("__heckle_tweaks");
    expect(el?.textContent).toContain(".card");
    expect(el?.textContent).toContain("padding: 4px");
    expect(el?.textContent).toContain("box-shadow: none");
  });

  it("later controls win on conflicting properties (last write wins)", () => {
    const override: TweaksPanel = {
      id: "p2",
      controls: [
        stops(),
        {
          id: "override",
          label: "Override",
          type: "toggle",
          defaultOn: true,
          onPatches: [
            { selector: ".card", property: "padding", value: "99px" },
          ],
          offPatches: [],
        },
      ],
    };
    applyPanel(override, buildDefaultSelections(override));
    const el = document.getElementById("__heckle_tweaks");
    expect(el?.textContent).toContain("padding: 99px");
    expect(el?.textContent).not.toContain("padding: 12px");
  });

  it("clearPanel removes the style element", () => {
    applyPanel(panel, buildDefaultSelections(panel));
    expect(document.getElementById("__heckle_tweaks")).not.toBeNull();
    clearPanel();
    expect(document.getElementById("__heckle_tweaks")).toBeNull();
  });
});
