import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

process.env.JWT_SECRET = "secreto-de-prueba-para-los-tests-de-presencia";
process.env.TWITCH_CLIENT_ID = "twitch-client";
process.env.TWITCH_CLIENT_SECRET = "twitch-secret";
process.env.TWITCH_BROADCASTER_ID = "2002";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));

import { processChatMessage } from "@/app/utils/chat/process";

import { refreshTwitchChatters, registerHeartbeat } from "./presence";

// Un mensaje en el chat activa los puntos del directo; la extensión y la lista
// de conectados de Twitch dicen quién sigue en él. Aquí se prueba que cada
// señal llega a su función de la base de datos (la regla está en la 0054).
describe("señales de presencia en el directo", () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let user = 100;
  const presenceCalls = () => fake.calls.filter((call) => call.fn.startsWith("watch_presence"));

  // Cada test usa un chatter distinto: el usuario vinculado se recuerda 30 s.
  const message = (text: string, platform: "kick" | "twitch" = "kick") =>
    processChatMessage({
      platform, messageId: `m-${Math.random()}`, chatterId: `chatter-${user}`, chatterName: "ana", text,
      isStreamer: false, isModerator: false,
    });

  beforeEach(() => {
    user += 1;
    fake = createFakeSupabase();
    state.db = fake;
    fake.tables.users = [
      { id: user, kick_id: `chatter-${user}`, twitch_id: `chatter-${user}`, is_banned: false, kick_username: "ana", twitch_username: "ana" },
    ];
    fake.tables.app_settings = [];
    fake.tables.economy_settings = [];
    fake.rpcs.chat_register_message = () => true;
    fake.rpcs.watch_presence_chat = () => true;
    fake.rpcs.watch_presence_heartbeat = () => ({ live: true, active: true, counted: true });
    fake.rpcs.watch_presence_twitch = (args) => (args.p_twitch_ids as string[]).length;
  });

  it("un mensaje de una cuenta vinculada activa (o renueva) su presencia, en su plataforma", async () => {
    await message("buenas a todos", "twitch");
    expect(presenceCalls()).toEqual([{ fn: "watch_presence_chat", args: { p_user_id: user, p_platform: "twitch" } }]);
  });

  it("vale cualquier mensaje, aunque sea corto: ya no hace falta «participar», basta con escribir", async () => {
    await message("gg");
    expect(presenceCalls()).toHaveLength(1);
  });

  it("los comandos no cuentan, ni los mensajes de quien no está vinculado o está baneado", async () => {
    await message("!puntos");
    await message("!bet A 500");
    expect(presenceCalls()).toEqual([]);

    fake.tables.users[0].is_banned = true;
    user += 1; // otro chatter: este no está en la tabla
    await message("hola");
    expect(presenceCalls()).toEqual([]);
  });

  it("un baneado no activa nada", async () => {
    fake.tables.users[0].is_banned = true;
    await message("hola");
    expect(presenceCalls()).toEqual([]);
  });

  it("el latido de la extensión devuelve lo que dice la base de datos", async () => {
    expect(await registerHeartbeat(7, "kick")).toEqual({ live: true, active: true, counted: true });
    expect(fake.calls.at(-1)).toEqual({ fn: "watch_presence_heartbeat", args: { p_user_id: 7, p_platform: "kick" } });
  });

  it("lee la lista de conectados de Twitch con la conexión del canal y la apunta", async () => {
    fake.tables.streamer_connections = [
      {
        platform: "twitch", platform_user_id: "2002", access_token: "token-del-canal", refresh_token: "r",
        expires_at: Math.floor(Date.now() / 1000) + 7200, scopes: "user:read:chat user:bot channel:bot moderator:read:chatters",
      },
    ];
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      urls.push(String(url));
      const second = String(url).includes("after=pagina2");
      return new Response(
        JSON.stringify({
          data: second ? [{ user_id: "30" }] : [{ user_id: "10" }, { user_id: "20" }],
          pagination: second ? {} : { cursor: "pagina2" },
        })
      );
    });

    expect(await refreshTwitchChatters()).toBe(3);
    expect(fake.calls.at(-1)).toEqual({ fn: "watch_presence_twitch", args: { p_twitch_ids: ["10", "20", "30"] } });
    expect(urls[0]).toBe("https://api.twitch.tv/helix/chat/chatters?broadcaster_id=2002&moderator_id=2002&first=1000");
    expect(urls).toHaveLength(2);
  });

  it("sin el permiso, sin conexión o si Twitch falla no apunta nada (vale entonces un mensaje por hora)", async () => {
    // Sin conexión del canal.
    fake.tables.streamer_connections = [];
    expect(await refreshTwitchChatters()).toBeNull();
    // Conexión de antes, sin el permiso de leer los conectados.
    fake.tables.streamer_connections = [
      { platform: "twitch", platform_user_id: "2002", access_token: "t", refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 7200, scopes: "user:read:chat user:bot channel:bot" },
    ];
    expect(await refreshTwitchChatters()).toBeNull();
    // Con permiso, pero Twitch contesta con error.
    fake.tables.streamer_connections[0].scopes = "user:read:chat moderator:read:chatters";
    vi.stubGlobal("fetch", async () => new Response("no", { status: 401 }));
    expect(await refreshTwitchChatters()).toBeNull();
    expect(presenceCalls()).toEqual([]);
  });
});
