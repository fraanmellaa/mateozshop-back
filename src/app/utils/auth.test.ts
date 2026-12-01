import { SignJWT } from "jose";
import { afterEach, describe, expect, it } from "vitest";

process.env.JWT_SECRET = "secreto-de-prueba-de-al-menos-32-caracteres";

import { verifyAdminToken, verifyPanelToken } from "./auth";

const token = (claims: Record<string, unknown>) =>
  new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(process.env.JWT_SECRET));

describe("versión de las sesiones de admin", () => {
  afterEach(() => {
    delete process.env.ADMIN_SESSION_VERSION;
  });

  it("sin versión configurada valen los tokens de antes (sin versión) y los de versión 1", async () => {
    expect(await verifyAdminToken(await token({ username: "admin", role: "admin" }))).toMatchObject({ role: "admin" });
    expect(await verifyAdminToken(await token({ username: "admin", role: "admin", sv: "1" }))).toMatchObject({ role: "admin" });
  });

  it("al subir la versión, las sesiones de admin anteriores dejan de valer (también en el panel del directo)", async () => {
    const old = await token({ username: "admin", role: "admin" });
    process.env.ADMIN_SESSION_VERSION = "2";
    expect(await verifyAdminToken(old)).toBeNull();
    expect(await verifyPanelToken(old)).toBeNull();
    expect(await verifyAdminToken(await token({ username: "admin", role: "admin", sv: "2" }))).toMatchObject({ role: "admin" });
    // Los mods no dependen de esto (se comprueban contra la base de datos).
    expect(await verifyPanelToken(await token({ username: "pepe", role: "mod", mid: 3 }))).toMatchObject({ role: "mod" });
  });
});
