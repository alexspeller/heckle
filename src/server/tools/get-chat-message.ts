import { z } from "zod";
import { chatStore } from "../session/chat-store.js";

export const name = "get_chat_message";
export const description =
  "Fetch the user's chat message + screenshot + viewport + url + history for a pending chat request. Call this in response to a user_chat_message channel event — the requestId is in the event's meta. Returns an image content block (full-page PNG of the dev page) and a text content block with message, history, url, viewport. Single-shot: once fetched, the payload is discarded; the session mapping stays live for submit_chat_reply.";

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
  const payload = chatStore.consumePayload(args.requestId);
  if (!payload) {
    return {
      _mcpRaw: true,
      isError: true,
      content: [
        {
          type: "text",
          text: `No pending chat request with id ${args.requestId} (may have expired or already been consumed).`,
        },
      ],
    };
  }

  const meta = {
    message: payload.content,
    history: payload.history,
    url: payload.url,
    viewport: payload.viewport,
  };

  const blocks: Array<ImageBlock | TextBlock> = [];
  if (payload.screenshotDataUrl) {
    const decoded = decodeDataUrl(payload.screenshotDataUrl);
    if (decoded) {
      blocks.push({
        type: "image",
        mimeType: decoded.mimeType,
        data: decoded.base64,
      });
    }
  }
  blocks.push({ type: "text", text: JSON.stringify(meta, null, 2) });

  return { _mcpRaw: true, content: blocks };
}

function decodeDataUrl(
  dataUrl: string,
): { mimeType: string; base64: string } | null {
  const match = dataUrl.match(/^data:([^;,]+)(?:;[^,]*)*,(.*)$/);
  if (!match) return null;
  const mimeType = match[1] || "image/png";
  const rawBody = match[2] || "";
  const isBase64 = /;base64[,;]/i.test(dataUrl);
  if (isBase64) return { mimeType, base64: rawBody };
  return {
    mimeType,
    base64: Buffer.from(decodeURIComponent(rawBody), "utf8").toString("base64"),
  };
}
