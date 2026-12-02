import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  access: {} as Record<string, { userId: string; token: string; scopes: string[] } | null | "caducado">,
  calls: [] as Array<{ url: string; method: string; body: unknown }>,
  replies: [] as Array<{ match: RegExp; status: number; body?: unknown }>,
  last: null as string | null,
}));

vi.mock("./connections", () => ({
  KICK_API: "https://api.kick.com/public/v1",
  TITLE_SCOPES: { kick: "channel:write", twitch: "channel:manage:broadcast" },
  getStreamerAccess: async (platform: string) => {
    const value = state.access[platform];
    if (value === "caducado") throw new Error("caducado");
    return value ?? null;
  },
}));

vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ limit: async () => ({ data: state.last ? [{ value: { titulo: state.last } }] : [] }) }) }),
      upsert: async (row: { value: { titulo: string } }) => {
        state.last = row.value.titulo;
        return { error: null };
      },
    }),
  }),
}));

const { getStreamTitles, setStreamTitles } = await import("./title");

const ok = { kick: { userId: "77", token: "k", scopes: ["channel:write"] }, twitch: { userId: "88", token: "t", scopes: ["channel:manage:broadcast"] } };

beforeEach(() => {
  process.env.TWITCH_CLIENT_ID = "cid";
  state.access = { ...ok };
  state.calls = [];
  state.replies = [];
  state.last = null;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    state.calls.push({ url, method: init.method ?? "GET", body: init.body ? JSON.parse(String(init.body)) : null });
    const reply = state.replies.find((item) => item.match.test(`${init.method ?? "GET"} ${url}`));
    const status = reply?.status ?? 204;
    return new Response(status === 204 ? null : JSON.stringify(reply?.body ?? {}), { status });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("título del directo", () => {
  it("lee el título y la categoría de cada plataforma", async () => {
    state.replies = [
      { match: /GET .*helix\/channels\?broadcaster_id=88/, status: 200, body: { data: [{ title: "Slots hoy", game_name: "Slots & Casino" }] } },
      { match: /GET .*public\/v1\/channels\?broadcaster_user_id=77/, status: 200, body: { data: [{ stream_title: "Otro", category: { name: "Slots & Casino" } }] } },
    ];
    expect(await getStreamTitles()).toEqual({
      twitch: { conectado: true, permiso: true, titulo: "Slots hoy", categoria: "Slots & Casino" },
      kick: { conectado: true, permiso: true, titulo: "Otro", categoria: "Slots & Casino" },
    });
  });

  it("cambia el título en las dos a la vez, con la categoría por nombre exacto", async () => {
    state.replies = [
      { match: /GET .*search\/categories/, status: 200, body: { data: [{ id: "1", name: "Slots" }, { id: "498566", name: "Slots & Casino" }] } },
      { match: /GET .*public\/v1\/categories/, status: 200, body: { data: [{ id: 28, name: "slots & casino" }] } },
    ];
    expect(await setStreamTitles("  Bonus  hunt ", "Slots & Casino")).toEqual({ twitch: { ok: true }, kick: { ok: true } });
    const patches = state.calls.filter((call) => call.method === "PATCH");
    expect(patches).toEqual([
      { url: "https://api.twitch.tv/helix/channels?broadcaster_id=88", method: "PATCH", body: { title: "Bonus hunt", game_id: "498566" } },
      { url: "https://api.kick.com/public/v1/channels", method: "PATCH", body: { stream_title: "Bonus hunt", category_id: 28 } },
    ]);
  });

  it("si no encuentra la categoría, cambia solo el título y lo avisa", async () => {
    state.replies = [
      { match: /GET .*search\/categories/, status: 200, body: { data: [{ id: "1", name: "Just Chatting" }] } },
      { match: /GET .*public\/v1\/categories/, status: 200, body: { data: [] } },
    ];
    const result = await setStreamTitles("Hola", "Slots & Casino");
    expect(result.twitch.ok).toBe(true);
    expect(result.twitch.aviso).toMatch(/No he encontrado la categoría «Slots & Casino» en Twitch/);
    expect(result.kick.aviso).toMatch(/en Kick/);
    expect(state.calls.filter((call) => call.method === "PATCH").map((call) => call.body)).toEqual([
      { title: "Hola" },
      { stream_title: "Hola" },
    ]);
  });

  it("cada plataforma da su resultado: sin permiso, sin conectar o con error", async () => {
    state.access = { twitch: { ...ok.twitch, scopes: ["user:read:chat"] }, kick: ok.kick };
    state.replies = [{ match: /PATCH .*kick/, status: 500 }];
    expect(await setStreamTitles("Hola")).toEqual({
      twitch: { ok: false, error: "Vuelve a conectar Twitch en Conexiones para poder cambiar el título" },
      kick: { ok: false, error: "Kick ha respondido con un error (500)" },
    });
    // Sin el permiso no se llama a Twitch.
    expect(state.calls.some((call) => call.url.includes("twitch"))).toBe(false);

    state.access = { twitch: null, kick: "caducado" };
    expect(await setStreamTitles("Hola")).toEqual({
      twitch: { ok: false, error: "Twitch no está conectado en Conexiones" },
      kick: { ok: false, error: "Kick: la conexión ha caducado, vuelve a conectarla en Conexiones" },
    });
  });

  it("Kick sin directo da el título vacío: se dice y se enseña el último puesto desde el panel", async () => {
    await setStreamTitles("El último");
    state.replies = [
      { match: /GET .*helix\/channels/, status: 200, body: { data: [{ title: "T", game_name: "Slots & Casino" }] } },
      { match: /GET .*public\/v1\/channels/, status: 200, body: { data: [{ stream_title: "", category: { id: 0, name: "" } }] } },
    ];
    const titles = await getStreamTitles();
    expect(titles.kick).toEqual({
      conectado: true,
      permiso: true,
      titulo: null,
      categoria: null,
      nota: "sin directo, la API de Kick no devuelve el título (aunque sí lo guarda)",
      ultimo: "El último",
    });
  });

  it("al leer, dice si falta el permiso", async () => {
    state.access = { twitch: { ...ok.twitch, scopes: [] }, kick: null };
    state.replies = [{ match: /GET .*helix\/channels/, status: 200, body: { data: [{ title: "T", game_name: "" }] } }];
    const titles = await getStreamTitles();
    expect(titles.twitch).toEqual({ conectado: true, permiso: false, titulo: "T", categoria: null });
    expect(titles.kick.conectado).toBe(false);
  });
});
