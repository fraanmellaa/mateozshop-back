import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/test/fakeSupabase";

const state = vi.hoisted(() => ({
  db: null as unknown,
  replies: [] as Array<{ platform: string; text: string; sinDirecto: boolean }>,
  rains: [] as unknown[],
  grants: [] as Array<{ allowOffline?: boolean }>,
  rainResult: { ok: false, reason: "NOT_LIVE" } as unknown,
  bets: 0,
  votes: 0,
  live: true,
}));
process.env.USER_NAME_ADMIN = "mateoz_admin";
vi.mock("@/app/utils/live/status", () => ({
  getLivePlatforms: async () => ({ live: state.live, kick: state.live, twitch: state.live }),
}));
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => (state.db as { client: unknown }).client }));
// El bot de mentira apunta qué se contesta y si esa respuesta vale sin directo.
vi.mock("./bot", () => ({
  replyInChat: async (platform: string, text: string, options: { sinDirecto?: boolean } = {}) => {
    state.replies.push({ platform, text, sinDirecto: options.sinDirecto === true });
  },
}));
vi.mock("./announce", () => ({ announceStreamPoints: async (result: unknown) => void state.rains.push(result) }));
vi.mock("@/app/utils/economy/rain", () => ({
  grantStreamPoints: async (input: { allowOffline?: boolean }) => {
    state.grants.push(input);
    return state.rainResult;
  },
}));
vi.mock("@/app/utils/products", () => ({
  getProducts: async () => [
    { name: "GTA VI (PS5)", auction_status: "in_progress", auction_ends_at: Math.floor(Date.now() / 1000) + 245, current_bid: 7200, current_bidder_name: "alvaro_23", min_next_bid: 7500 },
  ],
}));
vi.mock("@/app/utils/economy/leaderboard", () => ({
  getMonthlyLeaderboard: async () => ({ entries: [{ position: 1, username: "a", points: 182400 }, { position: 2, username: "b", points: 151900 }] }),
}));
vi.mock("@/app/utils/classicPredictions", () => ({
  betOpenClassicPrediction: async () => {
    state.bets += 1;
    return { predictionId: 1, option: 0, added: 500, amount: 500, balance: 0, duplicate: false };
  },
  getClassicOverlayPrediction: async () => null,
  lockClassicPrediction: async () => undefined,
  emitBetEvent: async () => undefined,
}));
vi.mock("@/app/utils/streamPredictions", () => ({
  getStreamOverlayPrediction: async () => null,
  voteStreamPrediction: async () => {
    state.votes += 1;
    return { predictionId: 1, number: 350, unit: "€" };
  },
  closeStreamPrediction: async () => undefined,
  emitBonusEvent: async () => undefined,
}));

import { parseChatCommand } from "./commands";
import { type ChatCommandContext, runChatCommand } from "./run";

let chatter = 0;
/** Cada test usa a alguien distinto: el bot contesta a cada persona una vez cada 30 s. */
const someone = (extra: Partial<ChatCommandContext> = {}): ChatCommandContext => ({
  platform: "kick",
  messageId: `m-${++chatter}`,
  chatterId: `c-${chatter}`,
  chatterName: "ana",
  authorized: false,
  user: { id: 7, is_banned: false },
  ...extra,
});
const say = async (text: string, context: ChatCommandContext = someone()) => {
  const command = parseChatCommand(text);
  if (!command) throw new Error(`no es un comando: ${text}`);
  await runChatCommand(command, context);
  return state.replies.at(-1);
};

describe("qué contesta el bot y cuándo vale sin directo", () => {
  beforeEach(() => {
    const fake = createFakeSupabase();
    fake.tables.users = [{ id: 7, total_points: 12350, used_points: 0, vip_points: 5000, is_verified: true }];
    state.db = fake;
    state.replies = [];
    state.rains = [];
    state.grants = [];
    state.rainResult = { ok: false, reason: "NOT_LIVE" };
    state.bets = 0;
    state.votes = 0;
    state.live = true;
  });

  it("las consultas se contestan también sin directo", async () => {
    expect(await say("!comandos")).toEqual({ platform: "kick", text: "!puntos · !prediccion · !paga 350 · !bet A 500 · !puja · !top", sinDirecto: true });
    expect(await say("!puntos")).toEqual({ platform: "kick", text: "@ana tienes 12.350 puntos · 5.000 VIP", sinDirecto: true });
    expect(await say("!top")).toEqual({ platform: "kick", text: "Top del mes: 1. @a 182.400 · 2. @b 151.900", sinDirecto: true });
    const auction = await say("!puja");
    expect(auction?.text).toMatch(/^Se puja por GTA VI \(PS5\): 7\.200 pts, va ganando @alvaro_23, cierra en 4:0\d · mateoz\.com$/);
    expect(auction?.sinDirecto).toBe(true);
    expect(await say("!prediccion")).toEqual({ platform: "kick", text: "Ahora no hay ninguna predicción abierta", sinDirecto: true });
    expect(state.replies).toHaveLength(5);
  });

  it("!puntos sin cuenta vinculada: se le dice que la vincule, también sin directo", async () => {
    expect(await say("!puntos", someone({ user: null }))).toEqual({ platform: "kick", text: "@ana vincula tu cuenta en mateoz.com", sinDirecto: true });
  });

  it("en Twitch, las mismas consultas sin la web ni enlaces", async () => {
    const twitch = () => someone({ platform: "twitch" });
    const texts = [
      (await say("!comandos", twitch()))?.text,
      (await say("!puja", twitch()))?.text,
      (await say("!top", twitch()))?.text,
      (await say("!prediccion", twitch()))?.text,
      (await say("!puntos", twitch()))?.text,
      (await say("!puntos", someone({ platform: "twitch", user: null })))?.text,
      (await say("!lluvia 20", someone({ platform: "twitch", authorized: true })))?.text,
    ];
    expect(texts).toHaveLength(7);
    for (const text of texts) expect(text, text).not.toMatch(/mateoz\.com|https?:|www\.|casino/i);
    expect(texts[5]).toBe("@ana vincula tu cuenta en la web");
    // !puja enseña la misma puja que en Kick (sin el enlace).
    expect(texts[1]).toMatch(/^Se puja por GTA VI \(PS5\): 7\.200 pts, va ganando @alvaro_23, cierra en 4:0\d$/);
    expect(state.replies.every((reply) => reply.sinDirecto)).toBe(true);
  });

  it("!lluvia sin directo: «Las lluvias solo funcionan en directo», y no reparte nada", async () => {
    expect(await say("!lluvia 20", someone({ authorized: true }))).toEqual({
      platform: "kick",
      text: "Las lluvias solo funcionan en directo",
      sinDirecto: true,
    });
    expect(state.rains).toEqual([]);
  });

  it("!lluvia de un mod no se salta el directo; la del streamer sí, y sin directo no se anuncia", async () => {
    await say("!lluvia 20", someone({ authorized: true }));
    expect(state.grants.at(-1)).toMatchObject({ allowOffline: false });

    state.rainResult = { ok: true, points: 20, recipients: 0, left: 2000, kind: "lluvia", live: false };
    await say("!lluvia 20", someone({ authorized: true, streamer: true }));
    expect(state.grants.at(-1)).toMatchObject({ allowOffline: true });
    expect(state.rains).toEqual([]);
    expect(state.replies).toEqual([{ platform: "kick", text: "Las lluvias solo funcionan en directo", sinDirecto: true }]);
  });

  it("!lluvia de quien no es el streamer ni un mod: se ignora sin contestar", async () => {
    await say("!lluvia 20", someone({ authorized: false }));
    expect(state.replies).toEqual([]);
  });

  it("con directo, !lluvia reparte y se anuncia (el anuncio va aparte y solo en directo)", async () => {
    state.rainResult = { ok: true, points: 20, recipients: 12, left: 1980, kind: "lluvia", live: true };
    await say("!lluvia 20", someone({ authorized: true }));
    expect(state.rains).toHaveLength(1);
    expect(state.replies).toEqual([]);
    // Otros rechazos (tope diario) solo pasan en directo: la respuesta no vale sin directo.
    state.rainResult = { ok: false, reason: "DAILY_CAP", left: 0 };
    expect(await say("!lluvia 20", someone({ authorized: true }))).toMatchObject({ text: "@ana tope diario de puntos alcanzado", sinDirecto: false });
  });

  it("!bet y !paga piden haber confirmado en la web que es mayor de edad (como la extensión)", async () => {
    const minor = () => someone({ user: { id: 7, is_banned: false, adult: false } });
    expect(await say("!bet A 500", minor())).toEqual({ platform: "kick", text: "@ana confirma en mateoz.com que eres mayor de edad", sinDirecto: false });
    expect((await say("!paga 350", someone({ platform: "twitch", user: { id: 7, is_banned: false, adult: false } })))?.text).toBe(
      "@ana confirma en la web que eres mayor de edad"
    );
    expect(state.bets + state.votes).toBe(0);
  });

  it("lo que mueve puntos (!bet, !paga) solo se contesta en directo", async () => {
    expect(await say("!bet A 500")).toEqual({ platform: "kick", text: "@ana 500 a la A", sinDirecto: false });
    expect(await say("!paga 350")).toEqual({ platform: "kick", text: "@ana 350€", sinDirecto: false });
    // `!prediccion 350` (con número) es un voto, no una consulta.
    expect(await say("!prediccion 350")).toEqual({ platform: "kick", text: "@ana 350€", sinDirecto: false });
    expect([state.bets, state.votes]).toEqual([1, 2]);
    // Y a quien no tiene cuenta vinculada tampoco se le contesta sin directo por esos comandos.
    expect(await say("!bet A 500", someone({ user: null }))).toMatchObject({ sinDirecto: false });
  });

  it("sin directo, !bet y !paga solo valen con una predicción de prueba que abrió el streamer", async () => {
    state.live = false;
    const fake = state.db as ReturnType<typeof createFakeSupabase>;
    // Abierta por un mod (o ninguna): no se juega ni se contesta.
    fake.tables.classic_predictions = [{ id: 1, status: "open", created_by: "un_mod" }];
    fake.tables.stream_predictions = [];
    await say("!bet A 500");
    await say("!paga 350");
    expect([state.bets, state.votes]).toEqual([0, 0]);
    expect(state.replies).toEqual([]);

    // Abiertas por el streamer (admin del panel): se juega y se contesta.
    fake.tables.classic_predictions.push({ id: 2, status: "open", created_by: "mateoz_admin" });
    fake.tables.stream_predictions = [{ id: 3, status: "open", created_by: "mateoz_admin" }];
    expect(await say("!bet A 500")).toEqual({ platform: "kick", text: "@ana 500 a la A", sinDirecto: true });
    expect(await say("!paga 350")).toEqual({ platform: "kick", text: "@ana 350€", sinDirecto: true });
    expect([state.bets, state.votes]).toEqual([1, 1]);

    // Si la abierta más nueva (a la que iría la jugada) es de un mod, no se juega.
    fake.tables.classic_predictions.push({ id: 4, status: "open", created_by: "un_mod" });
    await say("!bet A 500");
    expect(state.bets).toBe(1);
  });

  it("una respuesta por persona cada 30 segundos", async () => {
    const same = someone();
    await say("!comandos", same);
    await say("!top", same);
    expect(state.replies).toHaveLength(1);
  });
});
