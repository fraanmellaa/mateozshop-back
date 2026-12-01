import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

process.env.JWT_SECRET = "secreto-de-prueba-para-los-tests-del-bot";
process.env.KICK_BROADCASTER_USER_ID = "1001";
process.env.NEXT_PUBLIC_KICK_CLIENT_ID = "kick-client";
process.env.KICK_CLIENT_SECRET = "kick-secret";

const state = vi.hoisted(() => ({ db: null as unknown, live: { live: false, kick: false, twitch: false } }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));
vi.mock("@/app/utils/live/status", () => ({ getLivePlatforms: async () => state.live }));

import { replyInChat } from "./bot";
import { resetChatQueue } from "./send";

// La cola de respuestas: sin directo solo entran (y salen) las de las consultas.
describe("respuestas del bot con y sin directo", () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let sent: string[];

  beforeEach(() => {
    fake = createFakeSupabase();
    state.db = fake;
    state.live = { live: false, kick: false, twitch: false };
    sent = [];
    fake.tables.chat_bot_tokens = [
      { plataforma: "kick", user_id: "77", access_token: "k", refresh_token: "r", expires_at: new Date(Date.now() + 3600_000).toISOString(), ultimo_error: null },
    ];
    fake.tables.chat_outbox = [];
    // Como la función de la migración 0050: se lleva lo pendiente de esa plataforma.
    fake.rpcs.chat_outbox_claim = (args) => {
      const mine = fake.tables.chat_outbox.filter((row) => row.platform === args.p_platform);
      fake.tables.chat_outbox = fake.tables.chat_outbox.filter((row) => row.platform !== args.p_platform);
      return { texts: mine.map((row) => row.text), wait: 0 };
    };
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).content);
      return new Response(JSON.stringify({ data: { is_sent: true } }));
    });
    resetChatQueue();
  });

  it("sin directo, una consulta se contesta", async () => {
    await replyInChat("kick", "!puntos · !paga 350 · !bet A 500 · !puja · !top", { sinDirecto: true });
    expect(sent).toEqual(["!puntos · !paga 350 · !bet A 500 · !puja · !top"]);
  });

  it("sin directo, lo que mueve puntos ni se apunta ni se envía", async () => {
    await replyInChat("kick", "@ana 500 a la A");
    expect(fake.tables.chat_outbox).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("con directo se contesta todo, agrupado", async () => {
    state.live = { live: true, kick: true, twitch: false };
    fake.tables.chat_outbox.push({ platform: "kick", text: "@pepe 1.000 a la C", created_at: 1 });
    await replyInChat("kick", "@ana 500 a la A");
    expect(sent).toEqual(["@pepe 1.000 a la C · @ana 500 a la A"]);
  });

  it("sin la cuenta del bot conectada no se contesta nada, tampoco las consultas", async () => {
    fake.tables.chat_bot_tokens = [];
    await replyInChat("twitch", "Top del mes: 1. @a 182.400", { sinDirecto: true });
    expect(sent).toEqual([]);
  });
});
