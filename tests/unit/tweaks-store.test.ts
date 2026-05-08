import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { tweaksStore, type TweaksPayload } from "../../src/server/session/tweaks-store.js";

function samplePayload(sessionId = "s1"): TweaksPayload {
  return {
    sessionId,
    prompt: "make it editorial",
    screenshotDataUrl: "data:image/png;base64,abc",
    dom: "<html><body></body></html>",
    viewport: { width: 800, height: 600, devicePixelRatio: 1 },
    url: "http://localhost/",
    createdAt: Date.now(),
  };
}

describe("tweaksStore", () => {
  beforeEach(() => {
    tweaksStore.__reset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    tweaksStore.__reset();
    vi.useRealTimers();
  });

  it("round-trips a payload via consumePayload, then drops it", () => {
    tweaksStore.put("r1", samplePayload());
    const first = tweaksStore.consumePayload("r1");
    expect(first?.prompt).toBe("make it editorial");

    // second consume returns undefined but the session mapping stays
    const second = tweaksStore.consumePayload("r1");
    expect(second).toBeUndefined();
    expect(tweaksStore.getSessionId("r1")).toBe("s1");
  });

  it("expires the payload after 10 minutes but keeps the mapping", () => {
    tweaksStore.put("r1", samplePayload());
    vi.advanceTimersByTime(10 * 60 * 1000 + 1);
    expect(tweaksStore.consumePayload("r1")).toBeUndefined();
    expect(tweaksStore.getSessionId("r1")).toBe("s1");
  });

  it("drops the mapping after 30 minutes", () => {
    tweaksStore.put("r1", samplePayload());
    vi.advanceTimersByTime(30 * 60 * 1000 + 1);
    expect(tweaksStore.getSessionId("r1")).toBeUndefined();
  });

  it("deleteBySession clears every entry for that session", () => {
    tweaksStore.put("r1", samplePayload("s1"));
    tweaksStore.put("r2", samplePayload("s2"));
    tweaksStore.put("r3", samplePayload("s1"));
    tweaksStore.deleteBySession("s1");
    expect(tweaksStore.getSessionId("r1")).toBeUndefined();
    expect(tweaksStore.getSessionId("r2")).toBe("s2");
    expect(tweaksStore.getSessionId("r3")).toBeUndefined();
  });

  it("put on an existing id replaces the previous entry", () => {
    tweaksStore.put("r1", samplePayload("s1"));
    tweaksStore.put("r1", samplePayload("s2"));
    expect(tweaksStore.getSessionId("r1")).toBe("s2");
  });
});
