import { isMissingFunction } from "@/app/utils/products/currency";
import { addStreamEvent } from "@/app/utils/streamEvents";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { isResetBlocking } from "./monthly";
import {
  STREAM_BIGWIN_FROM,
  STREAM_MAXWIN_FROM,
  STREAM_POINTS_MAX,
  type RainKind,
} from "./schema";
import { getEconomySettings } from "./settings";

export type GrantStreamPointsInput = {
  /** Puntos por persona que se piden. Si no caben en el tope diario, se da lo que queda. */
  points: number;
  /** Quién lo lanza: el chat de Kick o Twitch (id del emisor), el Stream Deck, el panel del directo o el bot de Discord. */
  issuer: { platform: "kick" | "twitch" | "streamdeck" | "discord"; id: string };
  /** Id del mensaje del webhook: un reintento con el mismo id no paga dos veces. */
  eventId?: string;
  /**
   * Solo cuando la lanza el propio streamer (Stream Deck, panel de admin o
   * `!lluvia` del dueño del canal): no exige directo (migración 0055). Fuera de
   * directo nadie está sumando puntos, así que solo sale la animación.
   */
  allowOffline?: boolean;
};

export type StreamPointsRefusal =
  | "INVALID_AMOUNT" // no es un entero de 1 al tope diario
  | "DISABLED" // tope a 0, o reinicio mensual en marcha
  | "NOT_LIVE" // no hay directo
  | "DAILY_CAP" // ya se ha repartido el tope de hoy
  | "TOO_FAST" // el mismo emisor acaba de repartir (doble pulsación)
  | "MIGRATION_MISSING"; // falta aplicar la migración 0048

export type GrantStreamPointsResult =
  | {
      ok: true;
      /** Puntos por persona que se han dado (pueden ser menos de los pedidos). */
      points: number;
      /** Personas que han cobrado. */
      recipients: number;
      /** Lo que queda hoy del tope diario. */
      left: number;
      /** Animación del overlay y motivo en el libro de puntos. */
      kind: RainKind;
      /** false si se lanzó sin directo (solo el streamer puede). */
      live: boolean;
    }
  | { ok: false; reason: StreamPointsRefusal; left?: number };

type GrantRpc = {
  ok: boolean;
  reason?: "NOT_LIVE" | "DAILY_CAP" | "TOO_FAST";
  kind?: RainKind;
  recipients?: number;
  points?: number;
  left?: number;
  live?: boolean;
};

/**
 * Reparte puntos en directo (comando `!lluvia 50` o botón del Stream Deck)
 * entre quienes escribieron en el chat dentro de la ventana ANTERIOR al
 * reparto (una vez por usuario aunque esté en Kick y Twitch; sin baneados).
 * La cantidad es libre; el límite es el tope diario: la suma de lo repartido
 * en el día (hora de Andorra) no lo supera. Comprueba que hay directo, salvo
 * con `allowOffline` (solo el streamer, migración 0055). Todo ocurre en una
 * transacción SQL (economy_grant_stream_points, migraciones 0048, 0054 y 0055).
 */
export async function grantStreamPoints(input: GrantStreamPointsInput): Promise<GrantStreamPointsResult> {
  const { streamPoints } = await getEconomySettings();
  if (streamPoints.dailyCap < 1) return { ok: false, reason: "DISABLED" };
  if (!Number.isInteger(input.points) || input.points < 1 || input.points > Math.min(streamPoints.dailyCap, STREAM_POINTS_MAX)) {
    return { ok: false, reason: "INVALID_AMOUNT" };
  }
  // Durante el reinicio mensual no se reparte nada que el reinicio fuera a borrar.
  if (await isResetBlocking()) return { ok: false, reason: "DISABLED" };

  const call = (allowOffline: boolean) => getSupabaseAdmin().rpc("economy_grant_stream_points", {
    p_points: input.points,
    p_daily_cap: streamPoints.dailyCap,
    p_window_seconds: streamPoints.windowMinutes * 60,
    p_bigwin_from: STREAM_BIGWIN_FROM,
    p_maxwin_from: STREAM_MAXWIN_FROM,
    p_issuer_platform: input.issuer.platform,
    p_issuer_id: input.issuer.id,
    p_event_id: input.eventId ?? null,
    // Solo se manda cuando hace falta: así lo demás sigue funcionando aunque
    // aún no esté aplicada la migración 0055.
    ...(allowOffline ? { p_allow_offline: true } : {}),
  });
  let { data, error } = await call(input.allowOffline === true);
  // Sin la 0055 aplicada, la del streamer se lanza como siempre (solo en directo).
  if (error && input.allowOffline && isMissingFunction(error, "economy_grant_stream_points")) {
    ({ data, error } = await call(false));
  }
  if (error) {
    if (isMissingFunction(error, "economy_grant_stream_points")) return { ok: false, reason: "MIGRATION_MISSING" };
    throw new Error(`economy_grant_stream_points failed: ${error.message || "unknown error"}`);
  }

  const result = data as GrantRpc;
  if (!result.ok) return { ok: false, reason: result.reason ?? "NOT_LIVE", left: result.left };
  const live = result.live !== false;
  // Aviso al bot de Discord (nunca lanza). Una lluvia sin directo que no ha
  // cobrado nadie (solo la animación) no se anuncia, igual que en el chat.
  if (live || (result.recipients ?? 0) > 0) {
    await addStreamEvent("lluvia", {
      puntos: result.points ?? input.points,
      tipo: result.kind ?? "lluvia",
      personas: result.recipients ?? 0,
    });
  }
  return {
    ok: true,
    points: result.points ?? input.points,
    recipients: result.recipients ?? 0,
    left: result.left ?? 0,
    kind: result.kind ?? "lluvia",
    live,
  };
}

export type StreamEvent = { id: number; tipo: RainKind; puntos: number };

/** Los eventos de más de este tiempo ya no se enseñan: el overlay no repite repartos viejos. */
const OVERLAY_MAX_AGE_SECONDS = 120;
const OVERLAY_MAX_EVENTS = 20;

/**
 * Repartos para el overlay de monedas. Sin `since` (al abrir OBS) no devuelve
 * ninguno, solo el último id, para que no se repita nada anterior. Con `since`,
 * los posteriores a ese id, del más antiguo al más nuevo.
 */
export async function getStreamEvents(since: number | null): Promise<{ eventos: StreamEvent[]; ultimo: number }> {
  const supabase = getSupabaseAdmin();
  const { data: last, error: lastError } = await supabase
    .from("rain_events")
    .select("id")
    .order("id", { ascending: false })
    .limit(1);
  if (lastError) throw lastError;
  const ultimo = Number(last?.[0]?.id ?? 0);
  if (since === null || since >= ultimo) return { eventos: [], ultimo };

  const { data, error } = await supabase
    .from("rain_events")
    .select("id, kind, points")
    .gt("id", since)
    .gte("created_at", Math.floor(Date.now() / 1000) - OVERLAY_MAX_AGE_SECONDS)
    .order("id", { ascending: true })
    .limit(OVERLAY_MAX_EVENTS);
  if (error) throw error;

  return {
    eventos: (data ?? []).map((row) => ({ id: Number(row.id), tipo: row.kind as RainKind, puntos: Number(row.points) })),
    ultimo,
  };
}
