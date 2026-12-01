import { DEFAULT_STREAM_PREDICTION_SETTINGS } from "@/app/utils/streamPredictions/schema";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Minutos de directo vistos en total (contra multicuentas): para votar en
 * «¿cuánto paga?» y apostar en las Classic hace falta haber acumulado los que
 * diga el ajuste `minWatchMinutes` (por defecto 15; 0 lo desactiva). Los
 * minutos salen de `user_watch_days`, que suma uno por cada minuto pagado
 * viendo el directo.
 *
 * Una cuenta que ya llega no vuelve a bajar (los minutos solo suben), así que
 * se recuerda un rato y no se pregunta a la BD en cada jugada.
 */
const PASS_TTL_MS = 10 * 60_000;
const passed = new Map<number, { minutes: number; until: number }>();

export async function watchedMinutes(userId: number): Promise<number> {
  const { data, error } = await getSupabaseAdmin()
    .from("user_watch_days")
    .select("minutes")
    .eq("user_id", userId)
    .order("minutes", { ascending: false })
    .limit(1000);
  if (error) throw new Error(`watch minutes: ${error.message}`);
  return (data ?? []).reduce((sum, row) => sum + (Number((row as { minutes: unknown }).minutes) || 0), 0);
}

/**
 * ¿Le faltan minutos? Devuelve los que hacen falta si no llega, o null si
 * puede participar. Si la BD falla, deja pasar (es una ayuda, no puede tumbar
 * las apuestas).
 */
export async function missingWatchMinutes(userId: number, required: number): Promise<number | null> {
  if (!(required > 0)) return null;
  const hit = passed.get(userId);
  if (hit && hit.until > Date.now() && hit.minutes >= required) return null;
  try {
    const minutes = await watchedMinutes(userId);
    if (minutes >= required) {
      passed.set(userId, { minutes, until: Date.now() + PASS_TTL_MS });
      if (passed.size > 5000) passed.clear();
      return null;
    }
    return required;
  } catch (error) {
    console.error("[WATCH] no se pudieron leer los minutos vistos:", error instanceof Error ? error.message : error);
    return null;
  }
}

let setting: { value: number; until: number } | null = null;

/** El ajuste `minWatchMinutes` (ajustes de «¿cuánto paga?»), con ~30 s de caché. */
export async function getMinWatchMinutes(): Promise<number> {
  if (setting && setting.until > Date.now()) return setting.value;
  let value = DEFAULT_STREAM_PREDICTION_SETTINGS.minWatchMinutes;
  try {
    const { data, error } = await getSupabaseAdmin()
      .from("app_settings")
      .select("value")
      .eq("key", "stream_predictions")
      .limit(1);
    if (error) throw new Error(error.message);
    const stored = Number((data?.[0]?.value as { minWatchMinutes?: unknown } | undefined)?.minWatchMinutes);
    if (Number.isInteger(stored) && stored >= 0) value = stored;
  } catch (error) {
    console.error("[WATCH] no se pudo leer el mínimo de minutos:", error instanceof Error ? error.message : error);
  }
  setting = { value, until: Date.now() + 30_000 };
  return value;
}

/** Minutos que le faltan para participar (según el ajuste), o null si puede. */
export async function watchRequirement(userId: number): Promise<number | null> {
  return missingWatchMinutes(userId, await getMinWatchMinutes());
}

/** Solo para los tests y al guardar el ajuste. */
export function resetWatchTimeCache(): void {
  passed.clear();
  setting = null;
}
