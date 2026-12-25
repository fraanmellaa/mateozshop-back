import { NextRequest, NextResponse } from "next/server";

import { RATE_RULES, memoryRateLimit } from "@/app/utils/rateLimit";
import { type Refusal, ADULT_REQUIRED, NOT_LINKED } from "@/app/utils/predictionRefusals";
import { safeEqual } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * API del bot de Discord (`/api/discord/*`). El bot corre aparte y habla con el
 * back con la cabecera `x-bot-key: DISCORD_BOT_KEY`. A cada persona se la
 * identifica por su id de Discord (`users.discord_id`): todo el mundo entra a
 * la web con Discord, así que no hay que vincular nada más.
 *
 * Los errores van siempre como `{ motivo, mensaje }` (ver `predictionRefusals`).
 */
const MIN_KEY_LENGTH = 16;

export const noStore = { "Cache-Control": "no-store" };

export const botError = (motivo: string, mensaje: string, status: number) =>
  NextResponse.json({ motivo, mensaje }, { status, headers: noStore });

export const botRefusal = (refusal: Refusal) => botError(refusal.motivo, refusal.mensaje, refusal.status);

export const botOk = (data: object) => NextResponse.json(data, { headers: noStore });

/**
 * Puerta común: clave del bot y como mucho 50 peticiones por segundo. Devuelve
 * la respuesta de rechazo (401 o 429) o null si la petición puede seguir. Sin la
 * variable `DISCORD_BOT_KEY` (o demasiado corta) no entra nadie.
 */
export function refuseBotRequest(request: NextRequest): NextResponse | null {
  const expected = process.env.DISCORD_BOT_KEY?.trim() ?? "";
  if (expected.length < MIN_KEY_LENGTH || !safeEqual(request.headers.get("x-bot-key"), expected)) {
    return botError("CLAVE", "clave incorrecta", 401);
  }
  if (!memoryRateLimit("discord-bot", RATE_RULES.discordBot)) {
    return botError("PAUSA", "demasiadas peticiones, espera un segundo", 429);
  }
  return null;
}

/** Un id de Discord: solo cifras (snowflake). */
export const isDiscordId = (value: unknown): value is string => typeof value === "string" && /^\d{5,25}$/.test(value);

export type DiscordUser = {
  id: number;
  username: string;
  banned: boolean;
  points: number;
  verified: boolean;
  vipPoints: number;
  /** Ha confirmado en la web que es mayor de 18 (como pide la extensión para jugar). */
  adult: boolean;
};

/** Usuario de la tienda por su id de Discord. null si no existe o borró la cuenta. */
export async function findDiscordUser(discordId: string): Promise<DiscordUser | null> {
  const supabase = getSupabaseAdmin();
  const full = await supabase
    .from("users")
    .select("id, username, is_banned, total_points, used_points, is_verified, vip_points, deleted_at, adult_confirmed_at")
    .eq("discord_id", discordId)
    .limit(1);
  let row = full.data?.[0] as Record<string, unknown> | undefined;
  if (full.error) {
    // Sin las columnas de los VIP o del borrado de cuenta se lee lo básico. Un
    // fallo de otro tipo (red, Supabase caído) se propaga: la lectura básica no
    // trae deleted_at y dejaría jugar a cuentas borradas.
    const missingColumn = full.error.code === "42703" || full.error.code === "PGRST204";
    if (!missingColumn) throw full.error;
    const basic = await supabase
      .from("users")
      .select("id, username, is_banned, total_points, used_points")
      .eq("discord_id", discordId)
      .limit(1);
    if (basic.error) throw basic.error;
    row = basic.data?.[0] as Record<string, unknown> | undefined;
  }
  if (!row || row.deleted_at) return null;
  return {
    id: Number(row.id),
    username: String(row.username ?? ""),
    banned: Boolean(row.is_banned),
    points: Math.max((Number(row.total_points) || 0) - (Number(row.used_points) || 0), 0),
    verified: Boolean(row.is_verified),
    vipPoints: Number(row.vip_points) || 0,
    adult: Boolean(row.adult_confirmed_at),
  };
}

/** El usuario que puede jugar, o el rechazo (`NO_VINCULADO` / `BANEADO`) ya como respuesta. */
export async function requireDiscordPlayer(discordId: string): Promise<DiscordUser | NextResponse> {
  const user = await findDiscordUser(discordId);
  if (!user) return botRefusal(NOT_LINKED);
  if (user.banned) return botError("BANEADO", "tu cuenta no puede participar", 403);
  if (!user.adult) return botRefusal(ADULT_REQUIRED);
  return user;
}
