import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.STREAMDECK_KEY = "clave-del-stream-deck-de-prueba";

const state = vi.hoisted(() => ({ calls: [] as unknown[], result: null as unknown, announced: 0 }));
vi.mock("@/app/utils/economy/rain", () => ({
  grantStreamPoints: async (input: unknown) => {
    state.calls.push(input);
    return state.result;
  },
}));
vi.mock("@/app/utils/chat/announce", () => ({ announceStreamPoints: async () => void (state.announced += 1) }));
// `after` solo existe dentro de una petición de Next: aquí se ejecuta al momento.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));

import { GET } from "./route";

const press = (puntos: number) =>
  GET(new NextRequest(`https://back.test/api/streamdeck?puntos=${puntos}&key=${process.env.STREAMDECK_KEY}`));

describe("GET /api/streamdeck", () => {
  beforeEach(() => {
    state.calls = [];
    state.announced = 0;
  });

  it("es del streamer: no exige directo; sin directo sale la animación pero no se anuncia en el chat", async () => {
    state.result = { ok: true, points: 200, recipients: 0, left: 2000, kind: "bigwin", live: false };
    const response = await press(200);
    expect(response.status).toBe(200);
    expect(state.calls).toEqual([{ points: 200, issuer: { platform: "streamdeck", id: "streamdeck" }, allowOffline: true }]);
    expect(state.announced).toBe(0);
  });

  it("con directo se anuncia como siempre", async () => {
    state.result = { ok: true, points: 50, recipients: 12, left: 1950, kind: "lluvia", live: true };
    expect(await (await press(50)).json()).toEqual({ ok: true, dados: 50, personas: 12, quedan_hoy: 1950 });
    expect(state.announced).toBe(1);
  });
});
