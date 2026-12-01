import { createHash } from "crypto";

import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Bloqueo del login del panel: tras 5 fallos seguidos, ese usuario desde esa IP
 * queda bloqueado 15 minutos. Se lleva en la base de datos (funciones
 * `panel_login_*`, migración 0052) y, por si falta la migración o la base de
 * datos no responde, también en memoria.
 */
export const LOGIN_MAX_FAILS = 5;
export const LOGIN_BLOCK_SECONDS = 15 * 60;

/** Clave del par usuario + IP. Va con hash: no se guarda ni el usuario ni la IP. */
export function loginKey(username: string, ip: string): string {
  return createHash("sha256").update(`${username.trim().toLowerCase()}|${ip}`).digest("hex");
}

type Entry = { fails: number; lastAt: number; blockedUntil: number };
const memory = new Map<string, Entry>();
const MAX_ENTRIES = 5000;
const nowSeconds = () => Math.floor(Date.now() / 1000);

function memoryBlocked(key: string, now: number): number {
  return Math.max((memory.get(key)?.blockedUntil ?? 0) - now, 0);
}

function memoryFailed(key: string, now: number): number {
  if (memory.size >= MAX_ENTRIES) memory.clear();
  const entry = memory.get(key) ?? { fails: 0, lastAt: 0, blockedUntil: 0 };
  entry.fails = entry.lastAt < now - LOGIN_BLOCK_SECONDS ? 1 : entry.fails + 1;
  entry.lastAt = now;
  if (entry.fails >= LOGIN_MAX_FAILS) {
    entry.fails = 0;
    entry.blockedUntil = now + LOGIN_BLOCK_SECONDS;
  }
  memory.set(key, entry);
  return Math.max(entry.blockedUntil - now, 0);
}

async function rpcNumber(fn: string, args: Record<string, unknown>): Promise<number | null> {
  try {
    const { data, error } = await getSupabaseAdmin().rpc(fn, args);
    return error ? null : Number(data) || 0;
  } catch {
    return null;
  }
}

/** Segundos de bloqueo que le quedan a esa clave (0 = puede intentarlo). */
export async function loginBlockedFor(key: string): Promise<number> {
  const inDb = await rpcNumber("panel_login_blocked", { p_key: key });
  return Math.max(inDb ?? 0, memoryBlocked(key, nowSeconds()));
}

/** Apunta un fallo. Devuelve los segundos de bloqueo si con este se bloquea; si no, 0. */
export async function loginFailed(key: string): Promise<number> {
  const inMemory = memoryFailed(key, nowSeconds());
  const inDb = await rpcNumber("panel_login_failed", {
    p_key: key,
    p_max: LOGIN_MAX_FAILS,
    p_block_seconds: LOGIN_BLOCK_SECONDS,
  });
  return Math.max(inDb ?? 0, inMemory);
}

/** Login correcto: se olvidan los fallos. */
export async function loginSucceeded(key: string): Promise<void> {
  memory.delete(key);
  await rpcNumber("panel_login_ok", { p_key: key });
}

/** Solo para los tests. */
export function resetLoginGuardMemory(): void {
  memory.clear();
}
