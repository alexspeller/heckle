import { z } from "zod";
import { getSession } from "../session/registry.js";

export const name = "send_changes_now";
export const description =
  "Force-flush a session's queue: emits the channel event and clears the queue. Escape hatch — normally the user clicks 'Send' in the dock which triggers the same path.";

export const inputSchema = z
  .object({
    sessionId: z.string(),
  })
  .strict();
export type Input = z.infer<typeof inputSchema>;

export async function handler(args: Input): Promise<{ emitted: number }> {
  const session = getSession(args.sessionId);
  if (!session) throw new Error(`Unknown sessionId ${args.sessionId}`);
  const emitted = await session.forceFlush();
  return { emitted };
}
