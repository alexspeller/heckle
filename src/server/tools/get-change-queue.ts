import { z } from "zod";
import { getSession } from "../session/registry.js";
import type { Change } from "../../shared/types.js";

export const name = "get_change_queue";
export const description =
  "Return the current change queue for a session. Read-only; useful for debugging or inspecting what would be sent on confirm.";

export const inputSchema = z
  .object({
    sessionId: z.string(),
  })
  .strict();
export type Input = z.infer<typeof inputSchema>;

export async function handler(args: Input): Promise<{
  sessionId: string;
  changes: Change[];
}> {
  const session = getSession(args.sessionId);
  if (!session) throw new Error(`Unknown sessionId ${args.sessionId}`);
  return {
    sessionId: session.id,
    changes: session.snapshotChanges(),
  };
}
