import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

process.env.DISCORD_BOT_KEY = "clave-del-bot-de-prueba-0001";

const grant = vi.hoisted(() => ({ calls: [] as unknown[], result: null as unknown }));
vi.mock("@/app/utils/economy/rain", () => ({
  grantStreamPoints: async (input: unknown) => {
    grant.calls.push(input);
    return grant.result;
  },
}));
vi.mock("@/app/utils/chat/announce", () => ({ announceStreamPoints: async () => undefined }));
// `after` solo existe dentro de una petición de Next: aquí se ejecuta al momento.
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: () => unknown) => void task(),
}));

import { POST } from "./route";

const post = (body: unknown, key: string | null = process.env.DISCORD_BOT_KEY!) =>
  POST(
    new NextRequest("https://back.test/api/discord/lluvia", {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { "x-bot-key": key } : {}) },
      body: JSON.stringify(body),
    })
  );

describe("POST /api/discord/lluvia", () => {
  beforeEach(async () => {
    grant.calls = [];
    grant.result = { ok: true, points: 200, recipients: 87, left: 1800, kind: "bigwin" };
    await new Promise((resolve) => setTimeout(resolve, 1050)); // el freno del bot es por segundo
  });

  it("llama a la misma función de lluvia que el chat, el Stream Deck y el panel", async () => {
    const response = await post({ puntos: 200, discordId: "123456789012345678", requestId: "interaccion-0001" });
    expect(response.status).toBe(200);
    // El bot de Discord (mods) no se salta el directo.
    expect((grant.calls[0] as { allowOffline?: boolean }).allowOffline).toBeUndefined();
    expect(await response.json()).toEqual({ ok: true, dados: 200, personas: 87, quedan_hoy: 1800 });
    expect(grant.calls).toEqual([
      { points: 200, issuer: { platform: "discord", id: "123456789012345678" }, eventId: "discord:interaccion-0001" },
    ]);
  });

  it("sin requestId, el mismo emisor y la misma cantidad en la misma ventana comparten id (no reparte dos veces)", async () => {
    await post({ puntos: 300, discordId: "123456789012345678" });
    const [call] = grant.calls as Array<{ eventId?: string }>;
    expect(call.eventId).toMatch(/^discord:auto:123456789012345678:300:\d+$/);
  });

  it("el tope diario y el resto de rechazos llegan como { motivo, mensaje }", async () => {
    grant.result = { ok: false, reason: "DAILY_CAP", left: 0 };
    const capped = await post({ puntos: 200 });
    expect([capped.status, await capped.json()]).toEqual([409, { motivo: "TOPE", mensaje: "ya se ha llegado al tope diario de puntos" }]);
    grant.result = { ok: false, reason: "NOT_LIVE" };
    expect((await (await post({ puntos: 50 })).json()).motivo).toBe("SIN_DIRECTO");
  });

  it("sin la clave del bot no entra, y una cantidad que no vale no llega a repartir", async () => {
    expect((await post({ puntos: 200 }, null)).status).toBe(401);
    expect((await post({ puntos: 200 }, "otra-clave-cualquiera-000")).status).toBe(401);
    const bad = await post({ puntos: 0 });
    expect([bad.status, (await bad.json()).motivo]).toEqual([400, "CANTIDAD"]);
    expect((await post({ puntos: 12.5 })).status).toBe(400);
    expect(grant.calls).toEqual([]);
  });
});
