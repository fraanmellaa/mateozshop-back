import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  user: { id: 7, is_banned: false } as null | { id: number; is_banned: boolean },
  sent: [] as unknown[],
  tooFast: false,
}));

vi.mock("@/app/utils/users", () => ({ getUserByDiscordId: async () => state.user }));
vi.mock("@/app/utils/verification/chat", async () => {
  const real = await vi.importActual<typeof import("@/app/utils/verification/chat")>("@/app/utils/verification/chat");
  return {
    ...real,
    getChat: async () => ({ status: "open", messages: [], unread: 0 }),
    getUserUnreadCount: async () => 2,
    sendUserChatMessage: async (_id: number, body: unknown) => {
      if (state.tooFast) throw new real.ChatError("TOO_FAST", 429);
      state.sent.push(body);
      return { id: 1, author: "user", body };
    },
  };
});

const { GET, POST } = await import("./route");
const params = { params: Promise.resolve({ id: "123" }) };
const post = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/user/123/verification/chat", { method: "POST", body: JSON.stringify(body) }), params);

beforeEach(() => {
  state.user = { id: Math.floor(Math.random() * 1e6), is_banned: false };
  state.sent = [];
  state.tooFast = false;
});

describe("/api/user/[id]/verification/chat", () => {
  it("?unread=1 solo da el número de mensajes nuevos", async () => {
    const response = await GET(new NextRequest("http://localhost/api/user/123/verification/chat?unread=1"), params);
    expect(await response.json()).toEqual({ success: true, data: { unread: 2 } });
  });

  it("envía el mensaje del usuario", async () => {
    const response = await post({ mensaje: "Hola, ¿qué falta?" });
    expect(response.status).toBe(200);
    expect(state.sent).toEqual(["Hola, ¿qué falta?"]);
  });

  it("si escribe demasiado rápido, 429 con el motivo en español", async () => {
    state.tooFast = true;
    const response = await post({ mensaje: "otra" });
    expect(response.status).toBe(429);
    expect((await response.json()).mensaje).toMatch(/Espera/);
  });

  it("un baneado no puede escribir y sin usuario es 404", async () => {
    state.user = { id: 9, is_banned: true };
    expect((await post({ mensaje: "x" })).status).toBe(403);
    state.user = null;
    expect((await post({ mensaje: "x" })).status).toBe(404);
  });

  it("como mucho 10 mensajes por minuto por usuario", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await post({ mensaje: `m${i}` })).status);
    expect(codes.filter((code) => code === 200)).toHaveLength(10);
    expect(codes.at(-1)).toBe(429);
  });
});
