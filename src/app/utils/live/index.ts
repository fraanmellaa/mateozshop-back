import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { syncClassicPredictions } from "@/app/utils/classicPredictions";
import { fetchLiveInfo as fetchKickLive } from "@/app/utils/kick/live";
import { addStreamEvent } from "@/app/utils/streamEvents";
import { fetchTwitchLiveInfo as fetchTwitchLive } from "@/app/utils/twitch/helix";

import { maintainStreamerConnections } from "./connections";
import { andorraDay } from "./time";

type Platform = "kick" | "twitch";

// Lecturas "no está en directo" seguidas antes de cerrar una sesión abierta.
// Con el tick cada minuto, un fallo puntual de la API nunca corta el directo.
const CLOSE_AFTER_MISSES = 2;
// Si la plataforma lleva más de esto sin responder bien, se da el directo por
// terminado (si no, una sesión abierta se quedaría así para siempre).
const CLOSE_AFTER_ERROR_SECONDS = 15 * 60;
// Si la plataforma falla, el directo se sigue dando por encendido (para pagar
// puntos) solo durante este rato desde la última lectura buena en directo.
const CONFIRMED_GRACE_SECONDS = 3 * 60;

export type LiveState = {
  /** Hay alguna sesión de directo abierta (puede seguir abierta por margen). */
  live: boolean;
  /**
   * El directo está realmente encendido ahora: alguna plataforma lo acaba de
   * confirmar (o falló hace muy poco justo después de confirmarlo). Los puntos
   * por minuto solo se pagan con esto a true.
   */
  confirmed: boolean;
  kick: boolean;
  twitch: boolean;
  sessions: { kick: number | null; twitch: number | null };
  day: string;
};

type Reading =
  | { configured: false }
  | { configured: true; ok: true; live: boolean; title: string | null }
  | { configured: true; ok: false; error: string };

async function readPlatform(platform: Platform): Promise<Reading> {
  const needed =
    platform === "kick"
      ? ["KICK_BROADCASTER_USER_ID", "NEXT_PUBLIC_KICK_CLIENT_ID", "KICK_CLIENT_SECRET"]
      : ["TWITCH_BROADCASTER_ID", "TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET"];
  if (needed.some((name) => !process.env[name])) return { configured: false };

  try {
    const info = platform === "kick" ? await fetchKickLive() : await fetchTwitchLive();
    return { configured: true, ok: true, live: info.live, title: info.title };
  } catch (error) {
    return { configured: true, ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

type OpenSession = { id: number } | null;

async function getOpenSession(platform: Platform): Promise<OpenSession> {
  const { data, error } = await getSupabaseAdmin()
    .from("stream_sessions")
    .select("id")
    .eq("platform", platform)
    .is("ended_at", null)
    .limit(1);
  if (error) throw error;
  return data?.[0] ? { id: Number(data[0].id) } : null;
}

/** Abre la sesión. `opened` es false si otra ejecución simultánea la abrió antes. */
async function openSession(platform: Platform, now: number): Promise<{ id: number | null; opened: boolean }> {
  const supabase = getSupabaseAdmin();
  const day = andorraDay(now);

  const { data, error } = await supabase
    .from("stream_sessions")
    .insert({ platform, started_at: now, day })
    .select("id")
    .limit(1);

  if (error) {
    // Otra ejecución simultánea la abrió primero (índice único de sesión abierta).
    if (error.code === "23505") return { id: (await getOpenSession(platform))?.id ?? null, opened: false };
    throw error;
  }

  // El primer directo del día fija la fila; los siguientes no la tocan.
  const { error: dayError } = await supabase
    .from("live_days")
    .upsert({ day, first_started_at: now }, { onConflict: "day", ignoreDuplicates: true });
  if (dayError) throw dayError;

  const id = data?.[0] ? Number(data[0].id) : null;
  return { id, opened: id !== null };
}

async function updateState(platform: Platform, values: Record<string, unknown>) {
  const { error } = await getSupabaseAdmin()
    .from("live_state")
    .upsert({ platform, ...values }, { onConflict: "platform" });
  if (error) throw error;
}

async function getState(platform: Platform) {
  const { data, error } = await getSupabaseAdmin()
    .from("live_state")
    .select("misses, last_ok_at")
    .eq("platform", platform)
    .limit(1);
  if (error) throw error;
  return {
    misses: Number(data?.[0]?.misses ?? 0),
    lastOkAt: data?.[0]?.last_ok_at == null ? null : Number(data[0].last_ok_at),
  };
}

async function closeSession(id: number, now: number) {
  const { error } = await getSupabaseAdmin()
    .from("stream_sessions")
    .update({ ended_at: now })
    .eq("id", id)
    .is("ended_at", null);
  if (error) throw error;
}

type PlatformSync = {
  id: number | null;
  confirmed: boolean;
  /** Esta lectura ha abierto la sesión: el directo acaba de empezar en esta plataforma. */
  opened?: boolean;
  title?: string | null;
};

/**
 * Reconcilia una plataforma con su sesión abierta. Devuelve el id de la sesión
 * vigente y si el directo está confirmado en esta lectura.
 */
async function syncPlatform(platform: Platform, now: number): Promise<PlatformSync> {
  const reading = await readPlatform(platform);
  const open = await getOpenSession(platform);

  if (!reading.configured) {
    // Sin credenciales no hay forma de saber nada: una sesión huérfana se cierra.
    if (open) await closeSession(open.id, now);
    return { id: null, confirmed: false };
  }

  if (!reading.ok) {
    console.error(`Live status (${platform}) unavailable:`, reading.error);
    const state = await getState(platform);
    await updateState(platform, { last_error: reading.error.slice(0, 300), last_error_at: now });
    if (open && state.lastOkAt !== null && now - state.lastOkAt > CLOSE_AFTER_ERROR_SECONDS) {
      await closeSession(open.id, now);
      return { id: null, confirmed: false };
    }
    // Fallo puntual justo después de una lectura buena en directo (sin lecturas
    // negativas pendientes): se sigue pagando unos minutos, no más.
    const recent =
      open !== null &&
      state.misses === 0 &&
      state.lastOkAt !== null &&
      now - state.lastOkAt <= CONFIRMED_GRACE_SECONDS;
    return { id: open?.id ?? null, confirmed: recent };
  }

  if (reading.live) {
    await updateState(platform, { misses: 0, last_ok_at: now, last_error: null });
    if (open) return { id: open.id, confirmed: true };
    const session = await openSession(platform, now);
    return { id: session.id, confirmed: session.id !== null, opened: session.opened, title: reading.title };
  }

  if (!open) {
    await updateState(platform, { misses: 0, last_ok_at: now, last_error: null });
    return { id: null, confirmed: false };
  }

  const { misses } = await getState(platform);
  const next = misses + 1;
  if (next >= CLOSE_AFTER_MISSES) {
    await closeSession(open.id, now);
    await updateState(platform, { misses: 0, last_ok_at: now, last_error: null });
    return { id: null, confirmed: false };
  }
  // La sesión sigue abierta por si es un falso negativo, pero ya no se paga.
  await updateState(platform, { misses: next, last_ok_at: now, last_error: null });
  return { id: open.id, confirmed: false };
}

/**
 * Consulta Kick y Twitch, abre/cierra `stream_sessions` y registra `live_days`
 * (día de Andorra) al empezar el primer directo del día. Una plataforma que
 * falla no cierra su directo de golpe: hacen falta varias lecturas negativas
 * seguidas (o un cuarto de hora sin respuesta) para darlo por terminado.
 * También mantiene al día las conexiones del streamer (tokens, suscripciones).
 */
export async function syncLiveState(): Promise<LiveState> {
  const now = Math.floor(Date.now() / 1000);

  const [kick, twitch] = await Promise.allSettled([syncPlatform("kick", now), syncPlatform("twitch", now)]);
  const kickId = kick.status === "fulfilled" ? kick.value.id : null;
  const twitchId = twitch.status === "fulfilled" ? twitch.value.id : null;
  const confirmed =
    (kick.status === "fulfilled" && kick.value.confirmed) ||
    (twitch.status === "fulfilled" && twitch.value.confirmed);
  if (kick.status === "rejected") console.error("syncLiveState kick failed:", kick.reason);
  if (twitch.status === "rejected") console.error("syncLiveState twitch failed:", twitch.reason);

  try {
    await maintainStreamerConnections();
  } catch (error) {
    console.error("maintainStreamerConnections failed:", error);
  }

  // Empieza el directo: se avisa al bot de Discord una sola vez, aunque se emita
  // en Kick y en Twitch a la vez (si la otra plataforma ya estaba, no es un
  // directo nuevo). Nunca lanza.
  const kickSync = kick.status === "fulfilled" ? kick.value : null;
  const twitchSync = twitch.status === "fulfilled" ? twitch.value : null;
  const started = [kickSync, twitchSync].filter((sync) => sync?.opened);
  const alreadyLive = [kickSync, twitchSync].some((sync) => sync && sync.id !== null && !sync.opened);
  if (started.length > 0 && !alreadyLive) {
    await addStreamEvent("directo_on", {
      titulo: kickSync?.opened && kickSync.title ? kickSync.title : (started.find((sync) => sync?.title)?.title ?? ""),
      kick: Boolean(kickSync?.opened),
      twitch: Boolean(twitchSync?.opened),
    });
  }

  // Con el directo encendido se abren las Predicciones (Classic) de serie que
  // falten en este directo. No lanza nunca.
  if (kickId !== null || twitchId !== null) await syncClassicPredictions();

  return {
    live: kickId !== null || twitchId !== null,
    confirmed,
    kick: kickId !== null,
    twitch: twitchId !== null,
    sessions: { kick: kickId, twitch: twitchId },
    day: andorraDay(now),
  };
}
