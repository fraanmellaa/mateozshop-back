import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";

import { ADMIN_COOKIE } from "@/app/utils/auth";

import { proxy } from "./proxy";

const SECRET = "secreto-de-prueba-para-los-tests-del-panel";

const token = (payload: Record<string, unknown>, secret = SECRET) =>
  new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(secret));

function request(path: string, cookie?: string, init: { method?: string; origin?: string } = {}) {
  const headers = new Headers({ host: "panel.test" });
  if (cookie) headers.set("cookie", `${ADMIN_COOKIE}=${cookie}`);
  if (init.origin) headers.set("origin", init.origin);
  return new NextRequest(`https://panel.test${path}`, { method: init.method ?? "GET", headers });
}

/** Qué hace el proxy: deja pasar, corta con un código o manda a otra página. */
async function outcome(req: NextRequest): Promise<string | number> {
  const response = await proxy(req);
  if (response.headers.get("x-middleware-next") === "1") return "pasa";
  const location = response.headers.get("location");
  return location ? new URL(location).pathname : response.status;
}

describe("proxy · quién entra a qué", () => {
  let admin = "";
  let mod = "";

  beforeAll(async () => {
    process.env.JWT_SECRET = SECRET;
    process.env.API_BEARER_TOKEN = "bearer-de-prueba";
    admin = await token({ username: "mateoz", role: "admin" });
    mod = await token({ username: "pepe_mod", role: "mod", mid: 7 });
  });

  it("un mod no puede llamar a /api/admin/* (401) y sí a /api/directo/*", async () => {
    for (const path of ["/api/admin/users", "/api/admin/mods", "/api/admin/economy/settings", "/api/admin/stream-predictions"]) {
      expect(await outcome(request(path, mod)), path).toBe(401);
    }
    for (const path of ["/api/directo/estado", "/api/directo/slots?q=gates"]) {
      expect(await outcome(request(path, mod)), path).toBe("pasa");
    }
    expect(await outcome(request("/api/directo/lluvia", mod, { method: "POST", origin: "https://panel.test" }))).toBe("pasa");
  });

  it("el admin entra a las dos", async () => {
    expect(await outcome(request("/api/admin/users", admin))).toBe("pasa");
    expect(await outcome(request("/api/directo/estado", admin))).toBe("pasa");
    expect(await outcome(request("/users", admin))).toBe("pasa");
    expect(await outcome(request("/directo", admin))).toBe("pasa");
  });

  it("sin cookie, todo /api/directo/* da 401 y la página manda a /login", async () => {
    const paths = [
      "estado", "slots", "vista-previa", "abrir-bono", "cerrar-bono", "resultado-bono", "anular-bono",
      "abrir-apuesta", "cerrar-apuesta", "ganadora-apuesta", "anular-apuesta", "lluvia",
    ];
    for (const path of paths) {
      expect(await outcome(request(`/api/directo/${path}`)), path).toBe(401);
      expect(await outcome(request(`/api/directo/${path}`, undefined, { method: "POST" })), path).toBe(401);
    }
    expect(await outcome(request("/directo"))).toBe("/login");
    expect(await outcome(request("/api/admin/users"))).toBe(401);
  });

  it("un mod que va a otra página del panel acaba en /directo", async () => {
    expect(await outcome(request("/directo", mod))).toBe("pasa");
    for (const path of ["/", "/users", "/orders", "/economy", "/settings", "/stream-predictions", "/_next/image"]) {
      expect(await outcome(request(path, mod)), path).toBe("/directo");
    }
  });

  it("no vale un token firmado con otra clave, de otro rol o de mod sin su id", async () => {
    const forged = await token({ username: "pepe_mod", role: "mod", mid: 7 }, "otra-clave-distinta-de-la-del-panel");
    const other = await token({ username: "x", role: "viewer" });
    const noId = await token({ username: "pepe_mod", role: "mod" });
    for (const bad of [forged, other, noId, "no-es-un-token"]) {
      expect(await outcome(request("/api/directo/estado", bad))).toBe(401);
      expect(await outcome(request("/directo", bad))).toBe("/login");
    }
  });

  it("misma protección de origen que /api/admin: un POST desde otra web se rechaza", async () => {
    const evil = { method: "POST", origin: "https://otra-web.example" };
    expect(await outcome(request("/api/directo/lluvia", mod, evil))).toBe(403);
    expect(await outcome(request("/api/directo/lluvia", admin, evil))).toBe(403);
    expect(await outcome(request("/api/admin/mods", admin, evil))).toBe(403);
  });

  it("robots.txt se sirve sin sesión; el resto de páginas, no", async () => {
    expect(await outcome(request("/robots.txt"))).toBe("pasa");
    expect(await outcome(request("/login"))).toBe("pasa");
    expect(await outcome(request("/settings"))).toBe("/login");
  });
});

describe("proxy · CORS de la API de la extensión", () => {
  it("las peticiones de la extensión (también OPTIONS) salen con CORS, sea cual sea la respuesta de la ruta", async () => {
    for (const method of ["GET", "POST", "OPTIONS"]) {
      const response = await proxy(request("/api/extension/games/crash/cashout", undefined, { method }));
      expect(response.headers.get("x-middleware-next"), method).toBe("1");
      expect(response.headers.get("access-control-allow-origin"), method).toBe("*");
      expect(response.headers.get("access-control-allow-headers"), method).toMatch(/Authorization/);
    }
  });

  it("el resto de rutas no llevan CORS abierto", async () => {
    const response = await proxy(request("/api/overlay/bono"));
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});
