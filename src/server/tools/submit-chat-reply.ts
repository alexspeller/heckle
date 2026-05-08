import { z } from "zod";
import { chatStore } from "../session/chat-store.js";
import { getSession } from "../session/registry.js";

export const name = "submit_chat_reply";
export const description =
  "Push a reply back to the dock's chat panel for an in-flight chat request. Call this in response to a user_chat_message channel event. requestId MUST equal the request_id from the event meta. The content is the assistant's reply text — plain text or markdown; the dock renders it as-is.";

export const inputSchema = z
  .object({
    requestId: z.string().min(1),
    content: z.string().min(1).max(20000),
  })
  .strict();
export type Input = z.infer<typeof inputSchema>;

export async function handler(args: Input): Promise<{
  delivered: boolean;
  sessionId: string | null;
}> {
  const sessionId = chatStore.getSessionId(args.requestId);
  if (!sessionId) {
    throw new Error(
      `No pending chat request with id ${args.requestId} (it may have expired or already been answered).`,
    );
  }
  const session = getSession(sessionId);
  if (!session || !session.isAlive()) {
    chatStore.delete(args.requestId);
    return { delivered: false, sessionId };
  }
  session.pushChatReply(args.requestId, args.content);
  chatStore.delete(args.requestId);
  return { delivered: true, sessionId };
}
