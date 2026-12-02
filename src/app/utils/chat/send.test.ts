import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

process.env.JWT_SECRET = "secreto-de-prueba-para-los-tests-del-bot";
process.env.KICK_BROADCASTER_USER_ID = "1001";
process.env.NEXT_PUBLIC_KICK_CLIENT_ID = "kick-client";
process.env.KICK_CLIENT_SECRET = "kick-secret";
process.env.TWITCH_BROADCASTER_ID = "2002";
process.env.TWITCH_CLIENT_ID = "twitch-client";
process.env.TWITCH_CLIENT_SECRET = "twitch-secret";

const state = vi.hoisted(() => ({ db: null as unknown, live: { live: true, kick: true, twitch: true } }));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));
vi.mock("@/app/utils/live/status", () => ({ getLivePlatforms: async () => state.live }));

import { announceNotice, claimNotice } from "./announce";
import { CHAT_MESSAGE_LIMIT, enviarChat, fitChatText, resetChatQueue, twitchSafeText } from "./send";

type Call = { url: string; body: Record<string, unknown>; auth: string };

describe("escribir en el chat con la cuenta del bot", () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let calls: Call[];
  let respond: (url: string) => Response | Promise<Response>;

  beforeEach(() => {
    fake = createFakeSupabase();
    state.db = fake;
    state.live = { live: true, kick: true, twitch: true };
    const later = new Date(Date.now() + 3600_000).toISOString();
    fake.tables.chat_bot_tokens = [
      { plataforma: "kick", user_id: "77", nombre: "mateozshop", access_token: "kick-token", refresh_token: "r", expires_at: later, ultimo_error: null },
      { plataforma: "twitch", user_id: "88", nombre: "mateozshop", access_token: "twitch-token", refresh_token: "r", expires_at: later, ultimo_error: null },
    ];
    calls = [];
    respond = () => new Response(JSON.stringify({ data: [{ is_sent: true }] }), { status: 200 });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push({
        url: String(url),
        body: JSON.parse(String(init.body)),
        auth: String((init.headers as Record<string, string>).Authorization),
      });
      return respond(String(url));
    });
    resetChatQueue();
  });

  it("la cuenta del bot escribe en el canal de MateoZ, no en el suyo", async () => {
    expect(await enviarChat("kick", "hola")).toBe("sent");
    expect(await enviarChat("twitch", "hola")).toBe("sent");
    expect(calls).toEqual([
      {
        url: "https://api.kick.com/public/v1/chat",
        body: { content: "hola", type: "user", broadcaster_user_id: 1001 },
        auth: "Bearer kick-token",
      },
      {
        url: "https://api.twitch.tv/helix/chat/messages",
        body: { broadcaster_id: "2002", sender_id: "88", message: "hola" },
        auth: "Bearer twitch-token",
      },
    ]);
  });

  it("sin directo en una plataforma, no se envía nada a esa plataforma", async () => {
    state.live = { live: true, kick: true, twitch: false };
    expect(await enviarChat("twitch", "hola")).toBe("offline");
    expect(await enviarChat("kick", "hola")).toBe("sent");
    expect(calls.map((call) => new URL(call.url).host)).toEqual(["api.kick.com"]);

    state.live = { live: false, kick: false, twitch: false };
    expect(await enviarChat("kick", "hola")).toBe("offline");
    expect(calls).toHaveLength(1);
  });

  it("las consultas se contestan también sin directo, si quien llama lo pide", async () => {
    state.live = { live: false, kick: false, twitch: false };
    expect(await enviarChat("kick", "!puntos · !paga 350 · !bet A 500 · !puja · !top", { sinDirecto: true })).toBe("sent");
    expect(await enviarChat("twitch", "Top del mes: 1. @a 182.400 · mateoz.com", { sinDirecto: true })).toBe("sent");
    // Sin pedirlo (avisos de lluvias y predicciones), sin directo no sale nada.
    expect(await enviarChat("kick", "💰 ¡LLUVIA DE 50 PUNTOS!")).toBe("offline");
    expect(calls.map((call) => call.body.content ?? call.body.message)).toEqual([
      "!puntos · !paga 350 · !bet A 500 · !puja · !top",
      "Top del mes: 1. @a 182.400", // en Twitch, sin la web, también sin directo
    ]);
  });

  it("sin directo también se respeta 1 mensaje cada 1,5 segundos", async () => {
    state.live = { live: false, kick: false, twitch: false };
    const start = Date.now();
    await Promise.all([enviarChat("kick", "uno", { sinDirecto: true }), enviarChat("kick", "dos", { sinDirecto: true })]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(1450);
    expect(calls.map((call) => call.body.content)).toEqual(["uno", "dos"]);
  });

  it("sin cuenta del bot conectada no escribe (la conexión del canal no se usa)", async () => {
    fake.tables.chat_bot_tokens = [];
    fake.tables.streamer_connections = [{ platform: "kick", access_token: "canal", scopes: "chat:write" }];
    expect(await enviarChat("kick", "hola")).toBe("not_connected");
    delete fake.tables.chat_bot_tokens; // sin la migración 0053
    expect(await enviarChat("kick", "hola")).toBe("not_connected");
    expect(calls).toEqual([]);
  });

  it("en Twitch nunca sale la web ni un enlace, aunque el texto los traiga", async () => {
    await enviarChat("twitch", "🎰 ¡PREDICCIÓN ABIERTA! Premio: 2.500 pts. · Vincula tu cuenta en https://mateoz.com");
    await enviarChat("twitch", "Mira https://mateoz.com/puntos y http://otra.web/x ahora");
    await enviarChat("kick", "Premio: 2.500 pts. · Vincula tu cuenta en https://mateoz.com");
    expect(calls.map((call) => call.body.message ?? call.body.content)).toEqual([
      "🎰 ¡PREDICCIÓN ABIERTA! Premio: 2.500 pts.",
      "Mira y ahora",
      "Premio: 2.500 pts. · Vincula tu cuenta en https://mateoz.com",
    ]);
    expect(twitchSafeText("Se puja por PS5: 100 pts · mateoz.com")).toBe("Se puja por PS5: 100 pts");
  });

  it("como mucho 450 caracteres: lo que sobra se corta con «…»", async () => {
    const long = "🎲 " + "apuesta ".repeat(100);
    await enviarChat("kick", long);
    const sent = String(calls[0].body.content);
    expect(Array.from(sent)).toHaveLength(CHAT_MESSAGE_LIMIT);
    expect(sent.endsWith("…")).toBe(true);
    expect(fitChatText("  dos \n líneas  ")).toBe("dos líneas");
  });

  it("deja al menos 1,5 segundos entre mensaje y mensaje de una plataforma", async () => {
    const start = Date.now();
    await Promise.all([enviarChat("kick", "uno"), enviarChat("kick", "dos"), enviarChat("twitch", "tres")]);
    expect(Date.now() - start).toBeGreaterThanOrEqual(1450);
    expect(calls.filter((call) => call.url.includes("kick")).map((call) => call.body.content)).toEqual(["uno", "dos"]);
  });

  it("si el chat falla, no lanza: devuelve «failed» y sigue", async () => {
    respond = () => new Response("no", { status: 500 });
    expect(await enviarChat("kick", "hola")).toBe("failed");
    respond = () => {
      throw new Error("sin red");
    };
    expect(await enviarChat("twitch", "hola")).toBe("failed");
    // Twitch responde 200 pero dice que no lo ha publicado.
    respond = () => new Response(JSON.stringify({ data: [{ is_sent: false, drop_reason: { code: "msg_duplicate" } }] }));
    expect(await enviarChat("twitch", "hola")).toBe("failed");
  });

  it("renueva el token solo cuando le quedan menos de 5 minutos; si no puede, queda como desconectado", async () => {
    fake.tables.chat_bot_tokens[0].expires_at = new Date(Date.now() + 60_000).toISOString();
    respond = (url) =>
      url.includes("oauth/token")
        ? new Response(JSON.stringify({ access_token: "kick-nuevo", refresh_token: "r2", expires_in: 7200 }))
        : new Response(JSON.stringify({ data: { is_sent: true } }));
    // La petición del token va como formulario, no como JSON.
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const isToken = String(url).includes("oauth/token");
      calls.push({
        url: String(url),
        body: isToken ? Object.fromEntries(new URLSearchParams(String(init.body))) : JSON.parse(String(init.body)),
        auth: String((init.headers as Record<string, string>).Authorization ?? ""),
      });
      return respond(String(url));
    });

    expect(await enviarChat("kick", "hola")).toBe("sent");
    expect(calls[0]).toMatchObject({ url: "https://id.kick.com/oauth/token", body: { grant_type: "refresh_token", refresh_token: "r" } });
    expect(calls[1].auth).toBe("Bearer kick-nuevo");
    expect(fake.tables.chat_bot_tokens[0]).toMatchObject({ access_token: "kick-nuevo", refresh_token: "r2", ultimo_error: null });

    // Con margen de sobra no se vuelve a pedir.
    resetChatQueue();
    await enviarChat("kick", "otra");
    expect(calls.filter((call) => call.url.includes("oauth/token"))).toHaveLength(1);

    // El refresco falla: no se escribe y queda apuntado el error.
    fake.tables.chat_bot_tokens[0].expires_at = new Date(Date.now() + 60_000).toISOString();
    respond = () => new Response("no", { status: 400 });
    resetChatQueue();
    expect(await enviarChat("kick", "hola")).toBe("not_connected");
    expect(fake.tables.chat_bot_tokens[0].ultimo_error).toMatch(/Token request failed/);
  });
});

describe("un estado, un aviso", () => {
  beforeEach(() => {
    const fake = createFakeSupabase();
    state.db = fake;
    const seen = new Set<string>();
    fake.rpcs.chat_bot_aviso_claim = (args) => {
      const key = String(args.p_clave);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    };
  });

  it("un mismo estado no se envía dos veces", async () => {
    expect(await claimNotice("bono:12:cerrada")).toBe(true);
    expect(await claimNotice("bono:12:cerrada")).toBe(false);
    expect(await claimNotice("bono:12:resultado")).toBe(true);
  });

  it("sin la migración 0053 también se recuerda (en memoria)", async () => {
    state.db = createFakeSupabase();
    expect(await claimNotice("apuesta:99:abierta")).toBe(true);
    expect(await claimNotice("apuesta:99:abierta")).toBe(false);
  });

  it("avisar nunca lanza, aunque no se pueda escribir en el chat", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("sin red");
    });
    await expect(announceNotice(() => ({ estado: "abierta", texto: "🎰 ¡PREDICCIÓN ABIERTA!" }))).resolves.toBeUndefined();
  });
});
