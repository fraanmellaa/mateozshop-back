import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

process.env.JWT_SECRET = "secreto-de-prueba-para-los-tests-del-bot";
process.env.KICK_BROADCASTER_USER_ID = "1001";
process.env.NEXT_PUBLIC_KICK_CLIENT_ID = "kick-client";
process.env.KICK_CLIENT_SECRET = "kick-secret";
process.env.TWITCH_BROADCASTER_ID = "2002";
process.env.TWITCH_CLIENT_ID = "twitch-client";
process.env.TWITCH_CLIENT_SECRET = "twitch-secret";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));
vi.mock("@/app/utils/live/status", () => ({ getLivePlatforms: async () => ({ live: true, kick: true, twitch: true }) }));

import { resetChatQueue } from "@/app/utils/chat/send";

import { closeStreamPrediction, emitBonusEvent } from "./index";

// Un evento (bot de Discord) y un mensaje en el chat por cada estado de la
// predicción, lo dispare quien lo dispare; y el chat nunca tumba la predicción.
describe("avisar de un «¿cuánto paga?»", () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let status: "open" | "closed";
  let chat: Array<{ host: string; text: string }>;
  let chatWorks: boolean;

  beforeEach(() => {
    fake = createFakeSupabase();
    state.db = fake;
    status = "open";
    chat = [];
    chatWorks = true;
    const later = new Date(Date.now() + 3600_000).toISOString();
    fake.tables.chat_bot_tokens = [
      { plataforma: "kick", user_id: "77", access_token: "k", refresh_token: "r", expires_at: later, ultimo_error: null },
      { plataforma: "twitch", user_id: "88", access_token: "t", refresh_token: "r", expires_at: later, ultimo_error: null },
    ];
    fake.tables.stream_events = [];
    const now = Math.floor(Date.now() / 1000);
    fake.rpcs.stream_prediction_overlay = () => ({
      id: 12, status, expired: false, closesAt: now + 60, now, question: "¿Cuánto paga el bono?", unit: "€",
      winnerPoints: 2500, votes: 47, median: 250, recent: [], result: null, winner: null, closest: [],
      slot: { id: 1, name: "Le Fútbol", provider: "Hacksaw", image: null, bet: 2 },
    });
    fake.rpcs.stream_prediction_close = () => {
      status = "closed";
      return { ok: true, duplicate: false };
    };
    fake.rpcs.stream_event_add = (args) => fake.tables.stream_events.push({ type: args.p_type, data: args.p_data });
    const seen = new Set<string>();
    fake.rpcs.chat_bot_aviso_claim = (args) => !seen.has(String(args.p_clave)) && Boolean(seen.add(String(args.p_clave)));
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (!chatWorks) throw new Error("el chat no responde");
      const body = JSON.parse(String(init.body));
      chat.push({ host: new URL(String(url)).host, text: body.content ?? body.message });
      return new Response(JSON.stringify({ data: [{ is_sent: true }] }));
    });
    resetChatQueue();
  });

  it("al abrir: un evento para Discord y un mensaje en cada chat (en Twitch, sin la web)", async () => {
    await emitBonusEvent(12);
    expect(fake.tables.stream_events).toEqual([
      { type: "bono", data: expect.objectContaining({ id: 12, estado: "abierta", titulo: "¿Cuánto paga el bono?" }) },
    ]);
    expect(chat.map((message) => message.host).sort()).toEqual(["api.kick.com", "api.twitch.tv"]);
    const kick = chat.find((message) => message.host === "api.kick.com")!.text;
    const twitch = chat.find((message) => message.host === "api.twitch.tv")!.text;
    expect(kick).toBe(
      "🎰 ¡PREDICCIÓN ABIERTA! ¿Cuánto paga el bono de Le Fútbol (2€)? Escribe !paga y tu número, por ejemplo !paga 350. " +
        "Tienes 60 s. Premio: 2.500 pts al que más se acerque. · Vincula tu cuenta en https://mateoz.com"
    );
    expect(twitch).toMatch(/^🎰 ¡PREDICCIÓN ABIERTA!/);
    expect(twitch).not.toContain("mateoz.com");
  });

  it("un mismo estado no se envía dos veces, se dispare las veces que se dispare", async () => {
    await emitBonusEvent(12);
    await emitBonusEvent(12);
    await Promise.all([emitBonusEvent(12), emitBonusEvent(12)]);
    expect(fake.tables.stream_events).toHaveLength(1);
    expect(chat).toHaveLength(2); // uno en Kick y uno en Twitch

    // Otro estado sí se avisa: una vez.
    await closeStreamPrediction(12);
    await emitBonusEvent(12);
    await emitBonusEvent(12);
    expect(fake.tables.stream_events.map((event) => (event.data as { estado: string }).estado)).toEqual(["abierta", "cerrada"]);
    expect(chat.filter((message) => message.text.startsWith("🔒 ¡PREDICCIONES CERRADAS! 47 participantes"))).toHaveLength(2);
  });

  it("si el chat falla, la predicción se cierra igual y el evento de Discord sale", async () => {
    chatWorks = false;
    await expect(closeStreamPrediction(12)).resolves.toBeUndefined();
    await expect(emitBonusEvent(12)).resolves.toBeUndefined();
    expect(status).toBe("closed");
    expect(fake.tables.stream_events).toEqual([{ type: "bono", data: expect.objectContaining({ estado: "cerrada" }) }]);
    expect(chat).toEqual([]);
  });
});
