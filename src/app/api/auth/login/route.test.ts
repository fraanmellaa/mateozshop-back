import { jwtVerify } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { verifyAdminToken, verifyPanelToken } from "@/app/utils/auth";
import { resetLoginGuardMemory } from "@/app/utils/panel/loginGuard";
import { hashPassword } from "@/app/utils/panel/password";
import { createFakeSupabase } from "@/test/fakeSupabase";

const SECRET = "secreto-de-prueba-para-los-tests-del-panel";
process.env.JWT_SECRET = SECRET;
process.env.USER_NAME_ADMIN = "mateoz";
process.env.USER_PASSWORD_ADMIN = "la-clave-del-admin-de-prueba";

const db = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => (db.current as { client: unknown }).client,
}));

import { POST } from "./route";

const MOD_PASSWORD = "clave-larga-del-mod";
let ip = 0;

const login = (username: string, password: string, from = `10.0.0.${ip}`) =>
  POST(
    new NextRequest("https://panel.test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", "x-real-ip": from },
      body: JSON.stringify({ username, password }),
    })
  );

describe("login del panel", () => {
  let fake: ReturnType<typeof createFakeSupabase>;

  beforeEach(async () => {
    ip += 1; // cada test desde una IP distinta: el tope de intentos es por IP
    resetLoginGuardMemory();
    fake = createFakeSupabase();
    db.current = fake;
    fake.tables.panel_mods = [
      { id: 7, usuario: "pepe_mod", password_hash: await hashPassword(MOD_PASSWORD), activo: true, ultimo_acceso: null },
    ];
  });

  it("un mod entra, va a /directo y su sesión es de mod: 12 horas, httpOnly y estricta", async () => {
    const response = await login("Pepe_Mod", MOD_PASSWORD);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, role: "mod", redirect: "/directo" });

    const cookie = response.cookies.get("admin-session");
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: "strict", maxAge: 12 * 60 * 60, path: "/" });
    expect(await verifyPanelToken(cookie?.value)).toEqual({ username: "pepe_mod", role: "mod", modId: 7 });
    expect(await verifyAdminToken(cookie?.value)).toBeNull(); // no vale como sesión de admin
    const { payload } = await jwtVerify(cookie!.value, new TextEncoder().encode(SECRET));
    expect(payload.exp! - payload.iat!).toBe(12 * 60 * 60);
    expect(fake.tables.panel_mods[0].ultimo_acceso).toBeGreaterThan(0);
  });

  it("el admin sigue entrando como siempre", async () => {
    const response = await login("mateoz", "la-clave-del-admin-de-prueba");
    expect(await response.json()).toMatchObject({ success: true, role: "admin", redirect: "/" });
    expect(await verifyAdminToken(response.cookies.get("admin-session")?.value)).toMatchObject({ role: "admin" });
  });

  it("un mod desactivado no puede entrar, aunque la contraseña sea la buena", async () => {
    fake.tables.panel_mods[0].activo = false;
    const response = await login("pepe_mod", MOD_PASSWORD);
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "Credenciales inválidas" });
    expect(response.cookies.get("admin-session")).toBeUndefined();
  });

  it("mismo mensaje si falla la contraseña, si el usuario no existe o si falta la migración", async () => {
    expect((await login("pepe_mod", "otra-clave-cualquiera")).status).toBe(401);
    expect((await login("no_existe", MOD_PASSWORD)).status).toBe(401);
    delete fake.tables.panel_mods;
    const response = await login("pepe_mod", MOD_PASSWORD);
    expect([response.status, await response.json()]).toEqual([401, { error: "Credenciales inválidas" }]);
  });

  it("tras 5 fallos seguidos, ese usuario e IP quedan bloqueados 15 minutos", async () => {
    for (let i = 0; i < 4; i++) expect((await login("pepe_mod", "mala")).status).toBe(401);
    const fifth = await login("pepe_mod", "mala");
    expect(fifth.status).toBe(429);
    expect(fifth.headers.get("Retry-After")).toBe("900");

    // Bloqueado: ni con la contraseña buena.
    const blocked = await login("pepe_mod", MOD_PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.cookies.get("admin-session")).toBeUndefined();

    // Otro usuario desde la misma IP, y el mismo usuario desde otra IP, no están bloqueados.
    expect((await login("mateoz", "la-clave-del-admin-de-prueba")).status).toBe(200);
    expect((await login("pepe_mod", MOD_PASSWORD, "10.9.9.9")).status).toBe(200);
  });

  it("entrar bien pone los fallos a cero", async () => {
    for (let i = 0; i < 4; i++) await login("pepe_mod", "mala");
    expect((await login("pepe_mod", MOD_PASSWORD)).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login("pepe_mod", "mala")).status).toBe(401);
  });
});
