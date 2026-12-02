import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { username: "mateoz", role: "admin" } as null | { username: string; role: string },
  sets: [] as Array<{ titulo: string; categoria: string | null }>,
  logged: [] as unknown[],
}));
vi.mock("@/app/utils/panel/session", () => ({ getPanelUser: async () => state.user }));
vi.mock("@/app/utils/panel/actions", () => ({ logPanelAction: async (...args: unknown[]) => void state.logged.push(args) }));
vi.mock("@/app/utils/panel/directo", () => ({
  noStore: {},
  unauthorized: () => new Response(JSON.stringify({ success: false }), { status: 401 }),
}));
vi.mock("@/app/utils/live/title", () => ({
  getStreamTitles: async () => ({ twitch: { titulo: "A" }, kick: { titulo: "A" } }),
  setStreamTitles: async (titulo: string, categoria: string | null) => {
    state.sets.push({ titulo, categoria });
    return { twitch: { ok: true }, kick: { ok: false, error: "Kick ha respondido con un error (500)" } };
  },
}));

const { GET, POST } = await import("./route");

let ip = 0;
const post = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/directo/titulo", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "x-forwarded-for": `10.0.0.${++ip}` },
    })
  );

beforeEach(() => {
  state.user = { username: `mateoz${++ip}`, role: "admin" };
  state.sets = [];
  state.logged = [];
});

describe("/api/directo/titulo", () => {
  it("sin sesión no deja ni leer ni cambiar", async () => {
    state.user = null;
    expect((await GET(new NextRequest("http://localhost/api/directo/titulo"))).status).toBe(401);
    expect((await post({ titulo: "Hola" })).status).toBe(401);
    expect(state.sets).toEqual([]);
  });

  it("un mod no puede ni leer ni cambiar el título", async () => {
    state.user = { username: "pepe", role: "mod" };
    expect((await GET(new NextRequest("http://localhost/api/directo/titulo"))).status).toBe(403);
    expect((await post({ titulo: "Hola" })).status).toBe(403);
    expect(state.sets).toEqual([]);
  });

  it("devuelve el resultado de cada plataforma por separado", async () => {
    const response = await post({ titulo: "  Bonus   hunt ", categoria: "Slots & Casino" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      resultados: { twitch: { ok: true }, kick: { ok: false, error: "Kick ha respondido con un error (500)" } },
    });
    expect(state.sets).toEqual([{ titulo: "Bonus hunt", categoria: "Slots & Casino" }]);
    expect(state.logged).toHaveLength(1);
  });

  it("rechaza títulos vacíos, de más de 140 y categorías fuera de la lista", async () => {
    expect((await post({ titulo: "   " })).status).toBe(400);
    state.user = { username: "otro1", role: "admin" };
    expect((await post({ titulo: "x".repeat(141) })).status).toBe(400);
    state.user = { username: "otro2", role: "admin" };
    expect((await post({ titulo: "Hola", categoria: "Fortnite" })).status).toBe(400);
    expect(state.sets).toEqual([]);
  });
});
