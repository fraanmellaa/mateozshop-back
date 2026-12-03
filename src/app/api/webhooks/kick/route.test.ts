import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ claimed: new Set<string>(), processed: [] as string[] }));

vi.mock("@/app/utils/kick/webhook", () => ({ verifyKickSignature: async () => true }));
vi.mock("@/app/utils/live", () => ({ syncLiveState: async () => undefined }));
vi.mock("@/app/utils/chat/run", () => ({ runChatCommand: async () => undefined }));
vi.mock("@/app/utils/chat/process", () => ({
  processChatMessage: async (message: { messageId: string }) => {
    state.processed.push(message.messageId);
    return { command: null };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    rpc: async (_fn: string, args: { p_event_id: string }) => {
      const fresh = !state.claimed.has(args.p_event_id);
      state.claimed.add(args.p_event_id);
      return { data: fresh, error: null };
    },
  }),
}));

process.env.KICK_BROADCASTER_USER_ID = "1173997";
const { POST } = await import("./route");

const delivery = (headerId: string, bodyId: string) =>
  POST(
    new NextRequest("http://localhost/api/webhooks/kick", {
      method: "POST",
      headers: {
        "kick-event-message-id": headerId,
        "kick-event-message-timestamp": new Date().toISOString(),
        "kick-event-signature": "firma",
        "kick-event-type": "chat.message.sent",
      },
      body: JSON.stringify({
        message_id: bodyId,
        broadcaster: { user_id: 1173997 },
        sender: { user_id: 55, username: "ana", identity: { badges: [] } },
        content: "!bet A 500",
      }),
    })
  );

describe("webhook de Kick · mensajes repetidos", () => {
  it("el mismo mensaje de chat enviado dos veces (con otra cabecera) se procesa una sola vez", async () => {
    await delivery("envio-1", "msg-abc");
    await delivery("envio-2", "msg-abc");
    await delivery("envio-3", "msg-def");
    expect(state.processed).toEqual(["msg-abc", "msg-def"]);
  });
});
