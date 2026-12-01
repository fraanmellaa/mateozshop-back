import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ADMIN_COOKIE } from "@/app/utils/auth";
import { createFakeSupabase } from "@/test/fakeSupabase";

const SECRET = "secreto-de-prueba-para-los-tests-del-panel";
process.env.JWT_SECRET = SECRET;

const db = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => (db.current as { client: unknown }).client,
}));
// El estado del panel lee de media aplicación: aquí solo interesa la puerta de las acciones.
vi.mock("@/app/utils/live/status", () => ({ getLivePlatforms: async () => ({ live: true, kick: true, twitch: false }) }));
vi.mock("@/app/utils/economy/settings", () => ({
  getEconomySettings: async () => ({ streamPoints: { dailyCap: 2000, windowMinutes: 10 } }),
}));
vi.mock("@/app/utils/classicPredictions", async (original) => ({
  ...(await original<typeof import("@/app/utils/classicPredictions")>()),
  listClassicPredictionsForAdmin: async () => ({ available: true, now: 0, live: true, templates: [], items: [] }),
}));
vi.mock("@/app/utils/streamPredictions", async (original) => ({
  ...(await original<typeof import("@/app/utils/streamPredictions")>()),
  getStreamOverlayPrediction: async () => null,
}));

import { StreamPredictionError } from "@/app/utils/streamPredictions";

import { DirectoRefusal, directoAction } from "./directo";
import { getPanelUser } from "./session";

const token = (payload: Record<string, unknown>) =>
  new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(SECRET));

const post = (cookie: string | null, body: unknown = { puntos: 50 }) =>
  new NextRequest("https://panel.test/api/directo/lluvia", {
    method: "POST",
    headers: cookie ? { cookie: `${ADMIN_COOKIE}=${cookie}`, "content-type": "application/json" } : {},
    body: JSON.stringify(body),
  });

describe("panel del directo · puerta de las acciones", () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let mod = "";
  let admin = "";
  let user = 0;

  // Cada test usa un usuario distinto: el freno de 1 acción por segundo es por usuario.
  beforeEach(async () => {
    fake = createFakeSupabase();
    db.current = fake;
    const usuario = `mod_${++user}`;
    fake.tables.panel_mods = [{ id: 7, usuario, password_hash: "scrypt$x", activo: true }];
    fake.tables.panel_acciones = [];
    fake.rpcs.panel_accion_add = (args) => {
      fake.tables.panel_acciones.push({ id: fake.tables.panel_acciones.length + 1, quien: args.p_quien, rol: args.p_rol, accion: args.p_accion, datos: args.p_datos, creado_en: 1 });
      return fake.tables.panel_acciones.length;
    };
    fake.rpcs.stream_points_given_today = () => 1250;
    mod = await token({ username: usuario, role: "mod", mid: 7 });
    admin = await token({ username: `admin_${user}`, role: "admin" });
  });

  const lluvia = (run: () => Promise<Record<string, unknown>> = async () => ({ puntos: 50, personas: 12 })) =>
    directoAction("lluvia", z.object({ puntos: z.number().int().min(10).max(1000) }), run);

  it("cada acción deja su fila en panel_acciones, con quién, su rol y qué", async () => {
    const response = await lluvia()(post(mod));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ success: true, estado: { lluvias: { dadoHoy: 1250, tope: 2000 }, directo: { on: true } } });
    expect(fake.tables.panel_acciones).toEqual([
      { id: 1, quien: `mod_${user}`, rol: "mod", accion: "lluvia", datos: { puntos: 50, personas: 12 }, creado_en: 1 },
    ]);

    await lluvia()(post(admin));
    expect(fake.tables.panel_acciones[1]).toMatchObject({ quien: `admin_${user}`, rol: "admin", accion: "lluvia" });
  });

  it("sin cookie da 401 y no hace ni apunta nada", async () => {
    const run = vi.fn(async () => ({}));
    const response = await lluvia(run)(post(null));
    expect(response.status).toBe(401);
    expect(run).not.toHaveBeenCalled();
    expect(fake.tables.panel_acciones).toEqual([]);
  });

  it("con cookie de mod desactivado da 401: la sesión deja de valer al momento", async () => {
    const run = vi.fn(async () => ({}));
    expect((await lluvia(run)(post(mod))).status).toBe(200);

    fake.tables.panel_mods[0].activo = false; // el admin lo desactiva; su cookie sigue sin caducar
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const response = await lluvia(run)(post(mod));
    expect(response.status).toBe(401);
    expect(run).toHaveBeenCalledTimes(1);
    expect(await getPanelUser(post(mod))).toBeNull();
    // Al admin no le afecta.
    expect(await getPanelUser(post(admin))).toMatchObject({ role: "admin" });
  });

  it("tampoco vale si el mod se borró, si es de otro usuario o si falla la base de datos", async () => {
    fake.tables.panel_mods[0].usuario = "otro_nombre";
    expect(await getPanelUser(post(mod))).toBeNull();
    fake.tables.panel_mods.length = 0;
    expect(await getPanelUser(post(mod))).toBeNull();
    delete fake.tables.panel_mods; // sin la migración 0052
    expect(await getPanelUser(post(mod))).toBeNull();
  });

  it("una acción por segundo por usuario: la doble pulsación se frena", async () => {
    const run = vi.fn(async () => ({}));
    // Las dos pulsaciones caen en el mismo segundo.
    const clock = vi.spyOn(Date, "now").mockReturnValue(Math.floor(Date.now() / 1000) * 1000 + 100);
    const [first, second] = [await lluvia(run)(post(mod)), await lluvia(run)(post(mod))];
    clock.mockRestore();
    expect([first.status, second.status]).toEqual([200, 429]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(fake.tables.panel_acciones).toHaveLength(1);
  });

  it("datos que no valen: 400 y no se apunta nada", async () => {
    const response = await lluvia()(post(mod, { puntos: 5000 }));
    expect(response.status).toBe(400);
    expect(fake.tables.panel_acciones).toEqual([]);
  });

  it("si ya estaba hecho (otro mod se adelantó) no da error: devuelve el estado", async () => {
    const response = await lluvia(async () => {
      throw new StreamPredictionError("PREDICTION_NOT_OPEN", 409);
    })(post(mod));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, ya: true, estado: { bono: { estado: "nada" } } });
    expect(fake.tables.panel_acciones).toEqual([]);
  });

  it("un rechazo (lluvia sin directo, tope diario) llega como error con su texto", async () => {
    const response = await lluvia(async () => {
      throw new DirectoRefusal("Ya se ha llegado al tope diario de puntos.");
    })(post(mod));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ success: false, error: "Ya se ha llegado al tope diario de puntos." });
    expect(fake.tables.panel_acciones).toEqual([]);
  });
});
