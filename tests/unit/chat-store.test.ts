import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { chatStore } from "../../src/server/session/chat-store.js";
import type { Viewport } from "../../src/shared/types.js";

beforeAll(() => {
  // Tests work against the in-memory store only.
  chatStore.__setPersistEnabled(false);
});

const viewport: Viewport = { width: 800, height: 600, devicePixelRatio: 1 };

function payload(sessionId = "s1", screenshot = "data:image/png;base64,A=") {
  return {
    sessionId,
    content: "hi",
    history: [],
    screenshotDataUrl: screenshot,
    viewport,
    url: "http://localhost",
    createdAt: Date.now(),
  };
}

afterEach(() => chatStore.__reset());

describe("chatStore FIFO eviction", () => {
  it("keeps payload + mapping for the most recent entry", () => {
    chatStore.put("r1", payload());
    expect(chatStore.consumePayload("r1")?.content).toBe("hi");
    expect(chatStore.getSessionId("r1")).toBe("s1");
  });

  it("consume marks payload empty but keeps mapping", () => {
    chatStore.put("r1", payload());
    expect(chatStore.consumePayload("r1")?.content).toBe("hi");
    expect(chatStore.consumePayload("r1")).toBeUndefined();
    expect(chatStore.getSessionId("r1")).toBe("s1");
  });

  it("delete drops mapping", () => {
    chatStore.put("r1", payload());
    chatStore.delete("r1");
    expect(chatStore.getSessionId("r1")).toBeUndefined();
  });

  it("evicts heavy payloads past MAX_PAYLOAD_ENTRIES (=25) but keeps mapping", () => {
    // 30 entries → first 5 should lose their payload, all 30 keep mapping
    for (let i = 0; i < 30; i += 1) {
      chatStore.put(`r${i}`, payload(`s${i}`));
    }
    expect(chatStore.size()).toBe(30);
    // first 5 (oldest) lost payload
    for (let i = 0; i < 5; i += 1) {
      expect(chatStore.consumePayload(`r${i}`)).toBeUndefined();
      expect(chatStore.getSessionId(`r${i}`)).toBe(`s${i}`);
    }
    // last 25 still have payload
    for (let i = 5; i < 30; i += 1) {
      expect(chatStore.consumePayload(`r${i}`)?.sessionId).toBe(`s${i}`);
    }
  });

  it("drops entries entirely past MAX_ENTRIES (=200)", () => {
    for (let i = 0; i < 220; i += 1) {
      chatStore.put(`r${i}`, payload(`s${i}`));
    }
    expect(chatStore.size()).toBe(200);
    // first 20 evicted entirely
    for (let i = 0; i < 20; i += 1) {
      expect(chatStore.getSessionId(`r${i}`)).toBeUndefined();
    }
    // r20..r219 still there
    expect(chatStore.getSessionId("r20")).toBe("s20");
    expect(chatStore.getSessionId("r219")).toBe("s219");
  });

  it("re-putting same id moves it to the end (most recent)", () => {
    for (let i = 0; i < 25; i += 1) {
      chatStore.put(`r${i}`, payload(`s${i}`));
    }
    // Now refresh r0 — it should become the newest, keeping its payload.
    chatStore.put("r0", payload("s0-fresh"));
    // Adding 5 more pushes the now-second-oldest (r1) past MAX_PAYLOAD_ENTRIES.
    for (let i = 25; i < 30; i += 1) {
      chatStore.put(`r${i}`, payload(`s${i}`));
    }
    // r0 should still have its payload (it was just refreshed)
    expect(chatStore.consumePayload("r0")?.sessionId).toBe("s0-fresh");
    // r1..r4 should have lost theirs (they're now the oldest)
    expect(chatStore.consumePayload("r1")).toBeUndefined();
  });

  it("deleteBySession removes all entries for that session", () => {
    chatStore.put("r1", payload("sA"));
    chatStore.put("r2", payload("sB"));
    chatStore.put("r3", payload("sA"));
    chatStore.deleteBySession("sA");
    expect(chatStore.getSessionId("r1")).toBeUndefined();
    expect(chatStore.getSessionId("r2")).toBe("sB");
    expect(chatStore.getSessionId("r3")).toBeUndefined();
  });
});
