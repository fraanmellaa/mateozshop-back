import { fetchTwitchChatterIds } from "@/app/utils/live/connections";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Quién sigue en el directo (migración 0054). Los puntos por minuto, los puntos
 * VIP y las lluvias los cobra quien:
 *
 *  1. ha escrito al menos un mensaje en el chat en ESTE directo (activación), y
 *  2. sigue en él según alguna de estas vías: el latido de la extensión, la
 *     lista de conectados al chat de Twitch o un mensaje en la última hora.
 *
 * Aquí solo se apuntan las señales; quién cobra lo decide la función SQL
 * `watch_present_users`. Nada de esto lanza: sin la migración 0054 todo sigue
 * con la regla de antes (haber escrito en los últimos minutos).
 */
export type PresencePlatform = "kick" | "twitch";

const isMissing = (error: { code?: string; message?: string } | null) =>
  Boolean(error) &&
  (error?.code === "PGRST202" || error?.code === "42883" || /could not find the function/i.test(String(error?.message || "")));

// Sin la migración no se vuelve a preguntar en un minuto.
let missingUntil = 0;

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T | null> {
  if (Date.now() < missingUntil) return null;
  try {
    const { data, error } = await getSupabaseAdmin().rpc(fn, args);
    if (error) {
      if (isMissing(error)) missingUntil = Date.now() + 60_000;
      else console.error(`[PRESENCE] ${fn} falló:`, error.message);
      return null;
    }
    return data as T;
  } catch (error) {
    console.error(`[PRESENCE] ${fn} falló:`, error);
    return null;
  }
}

/** Un mensaje en el chat (no un comando) de una cuenta vinculada y sin baneo: activa o renueva. */
export async function registerChatPresence(userId: number, platform: PresencePlatform): Promise<void> {
  await call<boolean>("watch_presence_chat", { p_user_id: userId, p_platform: platform });
}

export type HeartbeatResult = {
  /** Hay directo. */
  live: boolean;
  /** Ya escribió en el chat en este directo: sus puntos están activados. */
  active: boolean;
  /** Este latido ha contado. */
  counted: boolean;
};

/** Latido de la extensión. null si falta la migración 0054. */
export function registerHeartbeat(userId: number, platform: PresencePlatform): Promise<HeartbeatResult | null> {
  return call<HeartbeatResult>("watch_presence_heartbeat", { p_user_id: userId, p_platform: platform });
}

/**
 * Lee la lista de conectados al chat de Twitch y la apunta. La llama el minuto
 * de economía cuando hay directo en Twitch. Si no se puede leer (canal sin
 * conectar o sin el permiso), no apunta nada y en Twitch vale la regla de Kick.
 */
export async function refreshTwitchChatters(): Promise<number | null> {
  if (Date.now() < missingUntil) return null;
  const ids = await fetchTwitchChatterIds();
  if (ids === null) return null;
  return call<number>("watch_presence_twitch", { p_twitch_ids: ids });
}

export type PresenceStatus = {
  live: boolean;
  active: boolean;
  /** Está cobrando este minuto. */
  earning: boolean;
  /** Hasta cuándo le vale su último mensaje si no hay otra vía (segundos Unix). */
  until: number | null;
};

/** Cómo está un usuario ahora. null si falta la migración 0054. */
export function getPresenceStatus(userId: number): Promise<PresenceStatus | null> {
  return call<PresenceStatus>("watch_presence_status", { p_user_id: userId });
}
