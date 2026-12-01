import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ calls: [] as Array<{ allowOffline?: boolean }> }));
vi.mock("@/app/utils/economy/rain", () => ({
  grantStreamPoints: async (input: { allowOffline?: boolean }) => {
    state.calls.push(input);
    return { ok: true, points: 50, recipients: 0, left: 2000, kind: "lluvia", live: false };
  },
}));
vi.mock("@/app/utils/chat/announce", () => ({ announceStreamPoints: async () => undefined }));
// La puerta del panel (sesión, freno, registro) ya tiene sus tests: aquí se
// guarda la acción para llamarla con un admin y con un mod.
const action = vi.hoisted(() => ({
  run: null as null | ((input: { puntos: number }, user: { role: string; username: string }) => Promise<unknown>),
}));
vi.mock("@/app/utils/panel/directo", () => ({
  DirectoRefusal: class extends Error {},
  directoAction: (_name: string, _schema: unknown, run: typeof action.run) => {
    action.run = run;
    return async () => new Response(null);
  },
}));

await import("./route");

describe("POST /api/directo/lluvia", () => {
  it("el admin (MateoZ) puede sin directo; un mod, solo en directo", async () => {
    await action.run!({ puntos: 50 }, { role: "admin", username: "mateoz" });
    await action.run!({ puntos: 50 }, { role: "mod", username: "pepe" });
    expect(state.calls.map((call) => call.allowOffline)).toEqual([true, false]);
  });
});
