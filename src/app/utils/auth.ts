import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { jwtVerify } from "jose";

import { requireEnv } from "@/lib/env";

export const ADMIN_COOKIE = "admin-session";

/**
 * Versión de las sesiones de admin. Para cerrar todas las sesiones de admin
 * abiertas (p. ej. si alguien robó una), se cambia ADMIN_SESSION_VERSION en
 * Vercel (por ejemplo a "2") y se vuelve a desplegar: los tokens con otra
 * versión dejan de valer. Sin la variable vale "1", también para los tokens de
 * antes, que no llevan versión.
 */
export function adminSessionVersion(): string {
  return process.env.ADMIN_SESSION_VERSION?.trim() || "1";
}

const currentAdminVersion = (payload: Record<string, unknown>) =>
  (typeof payload.sv === "string" ? payload.sv : "1") === adminSessionVersion();

export interface AdminUser {
  username: string;
  role: "admin";
}

/**
 * Verifica un token de sesión de admin. Exige el claim `role: "admin"`: otros
 * JWT firmados por el back (estados de OAuth, etc.) no valen como sesión.
 */
export async function verifyAdminToken(token: string | undefined): Promise<AdminUser | null> {
  if (!token) return null;

  try {
    const secret = new TextEncoder().encode(requireEnv("JWT_SECRET"));
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });

    if (payload.role !== "admin" || typeof payload.username !== "string" || !currentAdminVersion(payload)) {
      return null;
    }

    return { username: payload.username, role: "admin" };
  } catch {
    return null;
  }
}

/** Quien puede usar el panel del directo: el admin o un mod (`modId` = su fila en `panel_mods`). */
export type PanelUser = { username: string; role: "admin" } | { username: string; role: "mod"; modId: number };

/** Duración de la sesión de cada rol, en segundos. */
export const ADMIN_SESSION_SECONDS = 2 * 60 * 60;
export const MOD_SESSION_SECONDS = 12 * 60 * 60;

/**
 * Verifica un token de sesión del panel del directo: vale el de admin y el de
 * un mod (`role: "mod"`, con el id del mod). Solo mira la firma y la caducidad:
 * que el mod siga activo se comprueba aparte, en cada petición
 * (`utils/panel/session`). Para todo lo demás del panel se sigue exigiendo
 * `verifyAdminToken`.
 */
export async function verifyPanelToken(token: string | undefined): Promise<PanelUser | null> {
  if (!token) return null;

  try {
    const secret = new TextEncoder().encode(requireEnv("JWT_SECRET"));
    const { payload } = await jwtVerify(token, secret, { algorithms: ["HS256"] });
    if (typeof payload.username !== "string" || !payload.username) return null;

    if (payload.role === "admin") {
      return currentAdminVersion(payload) ? { username: payload.username, role: "admin" } : null;
    }
    if (payload.role === "mod" && typeof payload.mid === "number" && Number.isInteger(payload.mid) && payload.mid > 0) {
      return { username: payload.username, role: "mod", modId: payload.mid };
    }
    return null;
  } catch {
    return null;
  }
}

/** Admin de la petición actual (cookie), o null. */
export async function getAdminUser(): Promise<AdminUser | null> {
  const cookieStore = await cookies();
  return verifyAdminToken(cookieStore.get(ADMIN_COOKIE)?.value);
}

/**
 * Para route handlers de /api/admin y server actions del panel: el middleware
 * ya filtra, pero cada punto de entrada vuelve a comprobar la sesión.
 */
export const requireAdmin = getAdminUser;

/**
 * Para las páginas del panel: sin sesión de admin, a /login. El proxy ya lo
 * filtra, pero cada página lo comprueba otra vez antes de leer nada, para que
 * un fallo del proxy no deje ver datos.
 */
export async function requireAdminPage(): Promise<AdminUser> {
  const admin = await getAdminUser();
  if (!admin) redirect("/login");
  return admin;
}

export function adminUnauthorized() {
  return NextResponse.json(
    { success: false, error: "UNAUTHORIZED" },
    { status: 401 }
  );
}
