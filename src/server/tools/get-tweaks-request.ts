import { z } from "zod";
import { tweaksStore } from "../session/tweaks-store.js";
import { loadRubric } from "./tweaks-rubric.js";

export const name = "get_tweaks_request";
export const description =
  "Fetch the screenshot + DOM + prompt + viewport for a pending tweaks request. Call this in response to a user_requested_tweaks channel event — the requestId is in the event's meta. Returns the project's tweaks rubric (if a tweaks.md exists in the project root), an image content block (full-page PNG), and a text content block with prompt, url, viewport, and serialized DOM. Single-shot: once fetched, the payload is discarded (the session mapping stays live for submit_tweaks_panel).";

export const inputSchema = z
  .object({
    requestId: z.string().min(1),
  })
  .strict();
export type Input = z.infer<typeof inputSchema>;

type ImageBlock = { type: "image"; mimeType: string; data: string };
type TextBlock = { type: "text"; text: string };

export interface RawToolResult {
  _mcpRaw: true;
  content: Array<ImageBlock | TextBlock>;
  isError?: boolean;
}

export async function handler(args: Input): Promise<RawToolResult> {
  const payload = tweaksStore.consumePayload(args.requestId);
  if (!payload) {
    return {
      _mcpRaw: true,
      isError: true,
      content: [
        {
          type: "text",
          text: `No pending tweaks request with id ${args.requestId} (may have expired or already been consumed).`,
        },
      ],
    };
  }

  const { mimeType, base64 } = decodeDataUrl(payload.screenshotDataUrl);
  const meta = {
    prompt: payload.prompt,
    url: payload.url,
    viewport: payload.viewport,
    dom: payload.dom,
  };

  const rubric = await loadRubric();
  const blocks: Array<ImageBlock | TextBlock> = [];
  if (rubric) {
    // Front-load the rubric so it's the first thing Claude reads when
    // designing the panel — recency-of-instruction beats system-prompt
    // recall once the conversation grows.
    blocks.push({
      type: "text",
      text: `# Tweaks design guidance (from project's tweaks.md)\n\n${rubric}`,
    });
  }
  blocks.push({ type: "image", mimeType, data: base64 });
  blocks.push({ type: "text", text: JSON.stringify(meta, null, 2) });

  return {
    _mcpRaw: true,
    content: blocks,
  };
}

function decodeDataUrl(dataUrl: string): { mimeType: string; base64: string } {
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)*,(.*)$/);
  if (!match) {
    return { mimeType: "image/png", base64: "" };
  }
  const mimeType = match[1] || "image/png";
  const rawBody = match[2] || "";
  // If the body isn't base64-encoded (data URL with charset= instead of ;base64),
  // convert it to base64 so MCP image content is always base64.
  const isBase64 = /;base64[,;]/i.test(dataUrl);
  if (isBase64) return { mimeType, base64: rawBody };
  return { mimeType, base64: Buffer.from(decodeURIComponent(rawBody), "utf8").toString("base64") };
}
