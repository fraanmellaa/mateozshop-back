import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Eventos del directo para el bot de Discord (tabla `stream_events`, migración
 * 0051). El bot los lee con `/api/discord/eventos?desde=ID`.
 *
 *  · `directo_on`: empieza el directo (`datos.titulo`).
 *  · `lluvia`: un reparto de puntos (`datos.puntos`).
 *  · `apuesta` y `bono`: la predicción tal como la enseña su overlay, con `id`.
 *    Se apunta al abrirla, al cerrarla, al resolverla y al anularla.
 *
 * El overlay de monedas no lee de aquí: sigue con `rain_events`.
 */
export type StreamEventType = "directo_on" | "lluvia" | "apuesta" | "bono";

export type StreamEventRow = { id: number; tipo: StreamEventType; datos: Record<string, unknown> };

/** ¿Falta la migración 0051? */
const isMissing = (error: { code?: string; message?: string } | null) =>
  Boolean(error) &&
  (error?.code === "PGRST202" ||
    error?.code === "PGRST205" ||
    error?.code === "42883" ||
    error?.code === "42P01" ||
    /could not find the (function|table)/i.test(String(error?.message || "")));

/** Apunta un evento. Nunca lanza: quedarse sin avisar a Discord no puede tumbar a quien llama. */
export async function addStreamEvent(type: StreamEventType, data: object): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin().rpc("stream_event_add", { p_type: type, p_data: data });
    if (error && !isMissing(error)) console.error(`[EVENTS] no se pudo apuntar el evento ${type}:`, error.message);
  } catch (error) {
    console.error(`[EVENTS] no se pudo apuntar el evento ${type}:`, error);
  }
}

const MAX_EVENTS = 50;

/**
 * Eventos posteriores a `since`, del más antiguo al más nuevo, y el último id.
 * Sin `since` (el bot acaba de arrancar): ninguno, solo el último id, para no
 * repetir nada anterior. Sin la migración: lista vacía.
 */
export async function listStreamEvents(since: number | null): Promise<{ eventos: StreamEventRow[]; ultimo: number }> {
  const supabase = getSupabaseAdmin();
  const { data: last, error: lastError } = await supabase
    .from("stream_events")
    .select("id")
    .order("id", { ascending: false })
    .limit(1);
  if (lastError) {
    if (isMissing(lastError)) return { eventos: [], ultimo: 0 };
    throw lastError;
  }
  const ultimo = Number(last?.[0]?.id ?? 0);
  if (since === null || since >= ultimo) return { eventos: [], ultimo };

  const { data, error } = await supabase
    .from("stream_events")
    .select("id, type, data")
    .gt("id", since)
    .order("id", { ascending: true })
    .limit(MAX_EVENTS);
  if (error) throw error;

  const eventos = (data ?? []).map((row) => ({
    id: Number(row.id),
    tipo: row.type as StreamEventType,
    datos: (row.data ?? {}) as Record<string, unknown>,
  }));
  // Si hay más de los que caben, el bot sigue desde el último que se lleva.
  return { eventos, ultimo: eventos.length === MAX_EVENTS ? eventos[eventos.length - 1].id : ultimo };
}
