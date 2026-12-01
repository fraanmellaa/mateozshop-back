import { NextRequest, NextResponse } from "next/server";
import { SignJWT } from "jose";

import { ADMIN_COOKIE, ADMIN_SESSION_SECONDS, MOD_SESSION_SECONDS, adminSessionVersion } from "@/app/utils/auth";
import { loginBlockedFor, loginFailed, loginKey, loginSucceeded } from "@/app/utils/panel/loginGuard";
import { findModForLogin, touchModLogin } from "@/app/utils/panel/mods";
import { dummyHash, verifyPassword } from "@/app/utils/panel/password";
import { RATE_RULES, directIp, rateLimit } from "@/app/utils/rateLimit";
import { requireEnv, safeEqual } from "@/lib/env";

// Entrada al panel. Entra el admin (usuario y contraseña de las variables de
// entorno) y entran los mods de `panel_mods` (solo a /directo).
//
//  · Tope de intentos por IP.
//  · 5 fallos seguidos de un usuario desde una IP: bloqueo de 15 minutos.
//  · El mismo mensaje exista o no el usuario, esté o no desactivado el mod.

const invalid = () => NextResponse.json({ error: "Credenciales inválidas" }, { status: 401 });

const blocked = (seconds: number) =>
  NextResponse.json(
    { error: `Demasiados intentos fallidos. Vuelve a probar en ${Math.max(1, Math.ceil(seconds / 60))} minutos.` },
    { status: 429, headers: { "Retry-After": String(seconds) } }
  );

async function sign(payload: Record<string, unknown>, seconds: number): Promise<string> {
  const secret = new TextEncoder().encode(requireEnv("JWT_SECRET"));
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + seconds)
    .sign(secret);
}

export async function POST(request: NextRequest) {
  try {
    const ip = directIp(request.headers);
    const rule = RATE_RULES.adminLogin;
    if (!(await rateLimit(`admin-login:${ip}`, rule))) {
      return NextResponse.json(
        { error: "Demasiados intentos. Espera unos minutos y vuelve a probar." },
        { status: 429, headers: { "Retry-After": String(rule.windowSeconds) } }
      );
    }

    const body = await request.json().catch(() => null);
    const username = typeof body?.username === "string" ? body.username.slice(0, 200) : "";
    const password = typeof body?.password === "string" ? body.password.slice(0, 500) : "";

    const key = loginKey(username, ip);
    const wait = await loginBlockedFor(key);
    if (wait > 0) return blocked(wait);

    const adminUsername = requireEnv("USER_NAME_ADMIN");
    const adminPassword = requireEnv("USER_PASSWORD_ADMIN");

    // Se evalúan las dos comparaciones siempre (sin cortocircuito).
    const userOk = safeEqual(username, adminUsername);
    const passwordOk = safeEqual(password, adminPassword);

    if (userOk && passwordOk) {
      await loginSucceeded(key);
      const response = NextResponse.json(
        { success: true, message: "Autenticación exitosa", role: "admin", redirect: "/" },
        { status: 200 }
      );
      response.cookies.set(ADMIN_COOKIE, await sign({ username: adminUsername, role: "admin", sv: adminSessionVersion() }, ADMIN_SESSION_SECONDS), {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: ADMIN_SESSION_SECONDS,
        path: "/",
      });
      return response;
    }

    // No es el admin: ¿un mod? La contraseña se verifica siempre (contra un hash
    // de relleno si el usuario no existe) para que tarde lo mismo.
    const mod = userOk ? null : await findModForLogin(username.trim().toLowerCase());
    const hashOk = await verifyPassword(password, mod ? mod.passwordHash : await dummyHash());
    if (!mod || !hashOk || !mod.activo) {
      const now = await loginFailed(key);
      return now > 0 ? blocked(now) : invalid();
    }

    await loginSucceeded(key);
    await touchModLogin(mod.id);
    const response = NextResponse.json(
      { success: true, message: "Autenticación exitosa", role: "mod", redirect: "/directo" },
      { status: 200 }
    );
    // Sesión de mod: 12 horas y cookie estricta (no viaja desde otras webs).
    response.cookies.set(ADMIN_COOKIE, await sign({ username: mod.usuario, role: "mod", mid: mod.id }, MOD_SESSION_SECONDS), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      maxAge: MOD_SESSION_SECONDS,
      path: "/",
    });
    return response;
  } catch (error) {
    console.error("Error en login:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
