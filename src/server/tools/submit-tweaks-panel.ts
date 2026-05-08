import { z } from "zod";
import { TweaksPanelSchema } from "../../shared/protocol.js";
import { tweaksStore } from "../session/tweaks-store.js";
import { getSession } from "../session/registry.js";

export const name = "submit_tweaks_panel";
export const description =
  "Push a designed tweaks panel back to the user's live page. Call this after get_tweaks_request and after you've designed 2-3 expressive controls. `panel.id` must equal the `requestId` from the channel event. The user will play with the controls; their picks ride back via the normal user_confirmed_changes event as `tweak_applied` entries carrying authoritative patches[] arrays.";

export const inputSchema = z
  .object({
    requestId: z.string().min(1),
    panel: TweaksPanelSchema,
  })
  .strict();
export type Input = z.infer<typeof inputSchema>;

export async function handler(args: Input): Promise<{
  ok: true;
  sessionId: string;
}> {
  if (args.panel.id !== args.requestId) {
    throw new Error(
      `panel.id (${args.panel.id}) must equal requestId (${args.requestId}).`,
    );
  }
  const sessionId = tweaksStore.getSessionId(args.requestId);
  if (!sessionId) {
    throw new Error(
      `No tweaks request mapping for ${args.requestId} (may have expired).`,
    );
  }
  const session = getSession(sessionId);
  if (!session || !session.isAlive()) {
    throw new Error(
      `Session ${sessionId} is no longer connected; the user has closed the page.`,
    );
  }
  session.pushTweaksPanel(args.panel);
  // Panel delivered — drop the mapping so a stale re-send doesn't spam the UI.
  tweaksStore.delete(args.requestId);
  return { ok: true, sessionId };
}
