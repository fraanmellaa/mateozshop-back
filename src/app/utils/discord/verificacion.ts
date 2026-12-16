import { createHash, createHmac } from "crypto";

import { safeEqual } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Verificación del servidor de Discord (migración 0070).
 *
 * El bot firma un enlace con la clave compartida `DISCORD_BOT_KEY`:
 *   t = discordId.roleId.caduca(epoch s).firma
 * La página /api/discord/verificar comprueba la firma, mira la IP (VPN y si ya
 * la usó otra cuenta) y apunta el resultado. El bot da el rol o lo manda al staff.
 * La IP no se guarda en claro: solo su hash con sal (`DISCORD_VERIFY_SALT`, o la
 * clave del bot si no hay sal propia).
 */
const DAY = 86400;
const KEEP_DAYS = 180;

const key = () => process.env.DISCORD_BOT_KEY?.trim() ?? "";
const sign = (payload: string) => createHmac("sha256", key()).update(`verificar:${payload}`).digest("base64url").slice(0, 32);

export type VerifyToken = { discordId: string; roleId: string; expires: number };

export function readVerifyToken(t: string | null, now = Math.floor(Date.now() / 1000)): VerifyToken | null {
  if (!t || key().length < 16) return null;
  const m = /^(\d{5,25})\.(\d{5,25})\.(\d{9,11})\.([A-Za-z0-9_-]{32})$/.exec(t);
  if (!m) return null;
  const [, discordId, roleId, exp, sig] = m;
  if (!safeEqual(sig, sign(`${discordId}.${roleId}.${exp}`))) return null;
  if (Number(exp) < now) return null;
  return { discordId, roleId, expires: Number(exp) };
}

export const hashIp = (ip: string) =>
  createHash("sha256").update(`${process.env.DISCORD_VERIFY_SALT || key()}:${ip}`).digest("hex");

/** ¿VPN o proxy? null si no se pudo comprobar. Servicio: proxycheck.io (clave opcional PROXYCHECK_KEY). */
export async function isVpn(ip: string): Promise<boolean | null> {
  if (!/^[0-9a-fA-F:.]{3,64}$/.test(ip)) return null;
  try {
    const url = new URL(`https://proxycheck.io/v2/${encodeURIComponent(ip)}`);
    url.searchParams.set("vpn", "1");
    if (process.env.PROXYCHECK_KEY) url.searchParams.set("key", process.env.PROXYCHECK_KEY);
    const r = await fetch(url, { signal: AbortSignal.timeout(4000), cache: "no-store" });
    if (!r.ok) return null;
    const data = (await r.json()) as Record<string, { proxy?: string } | string>;
    const entry = data[ip];
    if (typeof entry !== "object" || !entry?.proxy) return null;
    return entry.proxy === "yes";
  } catch {
    return null;
  }
}

export type VerifyResult = { estado: "ok" | "revision" | "rechazada"; motivo: string | null };

/** Comprueba y apunta el intento. Una persona puede repetir (p. ej. tras quitar la VPN). */
export async function recordVerification(token: VerifyToken, ip: string, now = Math.floor(Date.now() / 1000)): Promise<VerifyResult> {
  const supabase = getSupabaseAdmin();
  const ipHash = hashIp(ip);
  const vpn = ip === "unknown" ? null : await isVpn(ip);

  // Otras cuentas que ya pasaron (o están en revisión) desde esta IP en los últimos 180 días.
  const { data: same, error } = await supabase
    .from("discord_verifications")
    .select("discord_id")
    .eq("ip_hash", ipHash)
    .neq("discord_id", token.discordId)
    .in("estado", ["ok", "revision"])
    .gte("created_at", now - KEEP_DAYS * DAY)
    .limit(20);
  if (error) throw error;
  const otras = Array.from(new Set((same ?? []).map((r) => String(r.discord_id))));

  let result: VerifyResult;
  if (vpn === true) result = { estado: "rechazada", motivo: "VPN o proxy" };
  else if (otras.length) result = { estado: "revision", motivo: "IP usada por otra cuenta" };
  else if (vpn === null) result = { estado: "revision", motivo: "no se pudo comprobar la IP" };
  else result = { estado: "ok", motivo: null };

  const { error: insertError } = await supabase.from("discord_verifications").insert({
    discord_id: token.discordId,
    role_id: token.roleId,
    ip_hash: ipHash,
    vpn: vpn === true,
    estado: result.estado,
    motivo: result.motivo,
    otras_cuentas: otras,
    created_at: now,
  });
  if (insertError) throw insertError;

  // Limpieza: lo de más de 180 días sobra.
  await supabase.from("discord_verifications").delete().lt("created_at", now - KEEP_DAYS * DAY);
  return result;
}
