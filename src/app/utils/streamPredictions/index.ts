import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { resetWatchTimeCache, watchRequirement } from "@/app/utils/accounts/watchTime";
import { type PredictionSlot, setPredictionSlot } from "@/app/utils/classicPredictions";
import { announceNotice, claimNotice } from "@/app/utils/chat/announce";
import { bonusNotice } from "@/app/utils/chat/eventTexts";
import { type BetOrigin, toBetOrigin } from "@/app/utils/classicPredictions/schema";
import { isResetBlocking } from "@/app/utils/economy/monthly";
import { bonusEvent } from "@/app/utils/overlays";
import { addStreamEvent } from "@/app/utils/streamEvents";

import {
  type Answer,
  type CreateStreamPredictionInput,
  DEFAULT_STREAM_PREDICTION_SETTINGS,
  type StreamPredictionKind,
  type StreamPredictionSettings,
  type StreamPredictionUnit,
  streamPredictionSettingsSchema,
} from "./schema";

/**
 * Predicciones del directo: el admin abre una pregunta, los usuarios votan
 * gratis una vez desde la extensión, el admin cierra la votación y luego pone
 * el resultado. Gana una sola persona (quien acierta o quien más se acerca; en
 * empate: con opciones, quien votó primero; con número, sorteo, migración 0061) y cobra puntos normales. Toda la lógica vive en
 * las funciones SQL `stream_prediction_*` (migraciones 0038, 0049 y 0051).
 *
 * Con tiempo para votar (`closesAt`, migración 0051) la votación se cierra sola:
 * pasada la hora no entra ningún voto y la primera lectura que lo ve la pasa a
 * cerrada (`autoCloseStreamPrediction`) y avisa al bot de Discord.
 *
 * No confundir con `utils/predictions` (los Pronósticos deportivos).
 */

export type StreamPredictionStatus = "open" | "closed" | "resolved" | "cancelled";

/** Fila del listado del panel. */
export type AdminStreamPrediction = {
  id: number;
  question: string;
  kind: StreamPredictionKind;
  options: string[];
  status: StreamPredictionStatus;
  winnerPoints: number;
  /** Unidad del número: € o x. */
  unit: StreamPredictionUnit;
  slot: PredictionSlot | null;
  streamStartedAt: number;
  resultOption: number | null;
  resultNumber: number | null;
  paidPoints: number;
  createdAt: number;
  /** Hora (segundos Unix) a la que se cierra sola la votación; null si se cierra a mano. */
  closesAt: number | null;
  closedAt: number | null;
  resolvedAt: number | null;
  votes: number;
  /** Votos de cada opción, en su orden (solo en las de opciones). */
  optionVotes: number[] | null;
  winner: { id: number; username: string | null; number: number | null } | null;
};

/** Lo que ve un usuario en la extensión. */
export type CurrentStreamPrediction = {
  id: number;
  question: string;
  kind: StreamPredictionKind;
  options: string[];
  status: "open" | "closed" | "resolved";
  winnerPoints: number;
  /** Unidad del número: € o x. */
  unit: StreamPredictionUnit;
  /** Fin del tiempo para votar (segundos Unix) y hora del servidor, para la cuenta atrás. */
  closesAt: number | null;
  now: number;
  votes: number;
  myVote: { option: number | null; number: number | null } | null;
  result: { option: number | null; number: number | null } | null;
  winner: { name: string; isMe: boolean } | null;
};

/** Errores de negocio (códigos de RAISE EXCEPTION y motivos de las funciones SQL). */
export class StreamPredictionError extends Error {
  code: string;
  status: number;

  extra: Record<string, unknown>;

  constructor(code: string, status: number, extra: Record<string, unknown> = {}) {
    super(code);
    this.name = "StreamPredictionError";
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

const SQL_ERRORS: Record<string, number> = {
  INVALID_PREDICTION: 400,
  INVALID_VOTE: 400,
  INVALID_RESULT: 400,
  PREDICTION_NOT_FOUND: 404,
  PREDICTION_CLOSED: 409,
  PREDICTION_NOT_OPEN: 409,
  PREDICTION_NOT_CLOSED: 409,
  PREDICTION_RESOLVED: 409,
  ALREADY_VOTED: 409,
  NO_PREDICTION: 404,
  USER_BANNED: 403,
  USER_NOT_FOUND: 404,
};

/** Mensajes para el panel. */
export const STREAM_PREDICTION_MESSAGES: Record<string, string> = {
  NOT_AVAILABLE: "Falta aplicar la migración 0038 en Supabase.",
  NOT_LIVE: "Solo se puede abrir una predicción con el directo encendido.",
  ALREADY_ACTIVE: "Ya hay una predicción en marcha. Ponle resultado o anúlala antes de abrir otra.",
  LIMIT_REACHED: "Ya se ha llegado al máximo de predicciones de este directo.",
  DISABLED: "Las predicciones están desactivadas (máximo por directo a 0).",
  RESET_IN_PROGRESS: "Hay un reinicio mensual en curso. Pon el resultado cuando termine.",
  INVALID_PREDICTION: "Revisa la pregunta y las opciones.",
  INVALID_RESULT: "El resultado no es válido para esta predicción.",
  PREDICTION_NOT_FOUND: "Esa predicción ya no existe.",
  PREDICTION_NOT_OPEN: "La votación ya no está abierta.",
  PREDICTION_NOT_CLOSED: "Cierra la votación antes de poner el resultado.",
  PREDICTION_RESOLVED: "Esa predicción ya tiene resultado.",
};

/** ¿El error dice que la migración 0038 todavía no está aplicada? */
function isMissingMigration(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = String(error.message || "");
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    /could not find the (function|table)/i.test(message) ||
    /(function|relation) .*stream_prediction.* does not exist/i.test(message)
  );
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await getSupabaseAdmin().rpc(fn, args);
  if (error) {
    if (isMissingMigration(error)) throw new StreamPredictionError("NOT_AVAILABLE", 503);
    const message = String(error.message || "").trim();
    if (message in SQL_ERRORS) throw new StreamPredictionError(message, SQL_ERRORS[message]);
    throw new Error(`Stream prediction RPC ${fn} failed: ${message || "unknown error"}`);
  }
  return data as T;
}

// ───────────── ajustes (app_settings, clave "stream_predictions") ─────────────

// La clave "predictions" ya la usan los Pronósticos: esta es otra.
const SETTINGS_KEY = "stream_predictions";

export async function getStreamPredictionSettings(): Promise<StreamPredictionSettings> {
  const { data, error } = await getSupabaseAdmin()
    .from("app_settings")
    .select("value")
    .eq("key", SETTINGS_KEY)
    .limit(1);

  if (error) {
    console.error("Error reading stream prediction settings, using defaults:", error);
    return DEFAULT_STREAM_PREDICTION_SETTINGS;
  }
  const parsed = streamPredictionSettingsSchema.safeParse({
    ...DEFAULT_STREAM_PREDICTION_SETTINGS,
    ...(data?.[0]?.value as object | undefined),
  });
  return parsed.success ? parsed.data : DEFAULT_STREAM_PREDICTION_SETTINGS;
}

/** Guarda los ajustes; null si no son válidos. */
export async function saveStreamPredictionSettings(
  input: unknown
): Promise<StreamPredictionSettings | null> {
  const parsed = streamPredictionSettingsSchema.safeParse(input);
  if (!parsed.success) return null;

  const { error } = await getSupabaseAdmin()
    .from("app_settings")
    .upsert(
      { key: SETTINGS_KEY, value: parsed.data, updated_at: Math.floor(Date.now() / 1000) },
      { onConflict: "key" }
    );
  if (error) throw error;
  resetWatchTimeCache();
  return parsed.data;
}

/** Bloque público para las bases legales. */
export async function getPublicStreamPredictionRules() {
  const settings = await getStreamPredictionSettings();
  return { winnerPoints: settings.winnerPoints, maxPerStream: settings.maxPerStream };
}

// ───────────── lecturas ─────────────

const toNumber = (value: unknown): number | null =>
  value === null || value === undefined || value === "" ? null : Number(value);

const toUnit = (value: unknown): StreamPredictionUnit => (value === "x" ? "x" : "€");

function toSlot(raw: unknown): PredictionSlot | null {
  const slot = raw as Partial<PredictionSlot> | null;
  if (!slot || !slot.name) return null;
  return {
    id: Number(slot.id),
    name: String(slot.name),
    provider: String(slot.provider ?? ""),
    image: slot.image ? String(slot.image) : null,
    bet: toNumber(slot.bet),
  };
}

/**
 * Listado del panel. `available: false` si la migración 0038 no está aplicada
 * (el panel lo avisa en vez de romperse).
 */
export async function listStreamPredictions(): Promise<{
  available: boolean;
  items: AdminStreamPrediction[];
}> {
  try {
    const rows = await rpc<Array<Record<string, unknown>> | null>("stream_prediction_admin_list", {
      p_limit: 30,
    });
    const items = (rows ?? []).map((row) => {
      const winner = row.winner as { id: number; username: string | null; number: unknown } | null;
      return {
        ...(row as unknown as AdminStreamPrediction),
        id: Number(row.id),
        options: Array.isArray(row.options) ? (row.options as string[]) : [],
        unit: toUnit(row.unit),
        slot: toSlot(row.slot),
        resultNumber: toNumber(row.resultNumber),
        closesAt: toNumber(row.closesAt),
        votes: Number(row.votes) || 0,
        optionVotes: Array.isArray(row.optionVotes) ? (row.optionVotes as unknown[]).map(Number) : null,
        winner: winner ? { id: winner.id, username: winner.username, number: toNumber(winner.number) } : null,
      };
    });
    // Se acabó el tiempo de la que está abierta: se cierra aquí mismo.
    const now = Math.floor(Date.now() / 1000);
    const expired = items.find((item) => item.status === "open" && item.closesAt !== null && item.closesAt <= now);
    if (expired) {
      await autoCloseStreamPrediction();
      expired.status = "closed";
      expired.closedAt = expired.closesAt;
    }
    return { available: true, items };
  } catch (error) {
    if (error instanceof StreamPredictionError && error.code === "NOT_AVAILABLE") {
      return { available: false, items: [] };
    }
    throw error;
  }
}

/**
 * Predicción que se enseña en la extensión (la que está en marcha o la última
 * resuelta hace poco). null si no hay ninguna o si falta la migración.
 */
export async function getCurrentStreamPrediction(
  userId: number
): Promise<CurrentStreamPrediction | null> {
  let row: Record<string, unknown> | null;
  try {
    row = await rpc<Record<string, unknown> | null>("stream_prediction_current", {
      p_user_id: userId,
    });
  } catch (error) {
    if (error instanceof StreamPredictionError && error.code === "NOT_AVAILABLE") return null;
    throw error;
  }
  if (!row) return null;
  if (row.expired) await autoCloseStreamPrediction();

  const pick = (value: unknown) => {
    const answer = value as { option: number | null; number: unknown } | null;
    return answer ? { option: answer.option ?? null, number: toNumber(answer.number) } : null;
  };
  return {
    id: Number(row.id),
    question: String(row.question ?? ""),
    kind: row.kind === "number" ? "number" : "options",
    options: Array.isArray(row.options) ? (row.options as unknown[]).map(String) : [],
    status: row.status as CurrentStreamPrediction["status"],
    winnerPoints: Number(row.winnerPoints) || 0,
    unit: toUnit(row.unit),
    closesAt: toNumber(row.closesAt),
    now: Number(row.now) || Math.floor(Date.now() / 1000),
    votes: Number(row.votes) || 0,
    myVote: pick(row.myVote),
    result: pick(row.result),
    winner: (row.winner as CurrentStreamPrediction["winner"]) ?? null,
    // Empate con la ruleta aún girando en el overlay: todavía sin resultado.
    ...(row.tied === true &&
    row.status === "resolved" &&
    typeof row.resolvedAt === "number" &&
    (Number(row.now) || Math.floor(Date.now() / 1000)) - row.resolvedAt < TIE_REVEAL_SECONDS
      ? { status: "closed" as const, result: null, winner: null }
      : {}),
  };
}

// ───────────── acciones del admin ─────────────

/**
 * Abre una predicción: con el máximo por directo y sin otra en marcha. Exige
 * directo salvo con `allowOffline`, que solo se manda cuando la abre el admin
 * (el streamer, para probar; migración 0056).
 */
export async function createStreamPrediction(
  input: CreateStreamPredictionInput,
  admin: string,
  options: { allowOffline?: boolean; winnerPoints?: number; capToDefault?: boolean } = {}
): Promise<{ id: number }> {
  const settings = await getStreamPredictionSettings();
  if (settings.maxPerStream < 1) throw new StreamPredictionError("DISABLED", 409);
  // Un mod abre la predicción y también pone el resultado: no puede subir el
  // premio por encima del de los ajustes (si no, con una cuenta suya votando
  // podría llevarse 50.000 puntos). Solo el admin elige premios mayores.
  const requested = options.winnerPoints ?? settings.winnerPoints;
  const winnerPoints = options.capToDefault ? Math.min(requested, settings.winnerPoints) : requested;

  const create = (allowOffline: boolean) =>
    rpc<{ ok: boolean; id?: number; reason?: string }>("stream_prediction_create", {
      p_question: input.question,
      p_kind: input.kind,
      p_options: input.kind === "options" ? (input.options ?? []) : null,
      // El premio de esta predicción (panel del directo) o, si no, el de los ajustes.
      p_winner_points: winnerPoints,
      p_max_per_stream: settings.maxPerStream,
      p_admin: admin,
      // Solo se manda cuando hace falta: así lo demás sigue funcionando aunque
      // aún no esté aplicada la migración 0056.
      ...(allowOffline ? { p_allow_offline: true } : {}),
    });
  let result: { ok: boolean; id?: number; reason?: string };
  try {
    result = await create(options.allowOffline === true);
  } catch (error) {
    // Sin la 0056, la del admin se abre como siempre (solo en directo).
    if (!(options.allowOffline && error instanceof StreamPredictionError && error.code === "NOT_AVAILABLE")) throw error;
    result = await create(false);
  }
  if (!result.ok || !result.id) {
    throw new StreamPredictionError(result.reason || "INVALID_PREDICTION", 409);
  }
  const id = Number(result.id);

  // Unidad y slot (migración 0049) van aparte: sin la migración la predicción
  // se abre igual, en € y sin slot.
  if (input.unit && input.unit !== "€") {
    const { error } = await getSupabaseAdmin().from("stream_predictions").update({ unit: input.unit }).eq("id", id);
    if (error) console.error(`[PREDICTIONS] no se pudo guardar la unidad de la predicción ${id}:`, error.message);
  }
  await setPredictionSlot("stream_predictions", id, input.slotId ?? null, input.slotBet ?? null);
  // Tiempo para votar (migración 0051): sin la migración se cierra a mano.
  if (input.voteSeconds) {
    try {
      await rpc("stream_prediction_set_timer", { p_prediction_id: id, p_seconds: input.voteSeconds });
    } catch (error) {
      console.error(`[PREDICTIONS] no se pudo poner el tiempo de la predicción ${id}:`, error);
    }
  }
  return { id };
}

/**
 * Cierre automático: si la predicción abierta ya ha agotado su tiempo, la pasa
 * a cerrada. Solo una llamada lo consigue (las demás reciben null) y esa es la
 * que avisa al bot de Discord. Devuelve el id de la que ha cerrado. Nunca lanza.
 */
export async function autoCloseStreamPrediction(): Promise<number | null> {
  try {
    const closed = await rpc<number | null>("stream_prediction_autoclose", {});
    if (closed === null || closed === undefined) return null;
    await emitBonusEvent(Number(closed));
    return Number(closed);
  } catch (error) {
    if (!(error instanceof StreamPredictionError && error.code === "NOT_AVAILABLE")) {
      console.error("[PREDICTIONS] no se pudo cerrar la votación al acabar el tiempo:", error);
    }
    return null;
  }
}

/**
 * Avisa de cómo está ahora una predicción de número (abierta, cerrada, con
 * resultado o anulada): apunta el evento `bono` para el bot de Discord y lo
 * dice en el chat de Kick y de Twitch. Es el ÚNICO sitio desde el que se avisa,
 * lo dispare quien lo dispare (panel de admin, /directo, `!cerrar`, cierre
 * automático), y cada estado se avisa una sola vez. Nunca lanza.
 */
export async function emitBonusEvent(id: number): Promise<void> {
  try {
    let prediction = await getStreamOverlayPrediction(60, id);
    if (!prediction) {
      // Sin la migración 0051 no se puede pedir por id: vale la del overlay si es esta.
      const current = await getStreamOverlayPrediction(60);
      prediction = current && current.id === id ? current : null;
    }
    if (!prediction) return;
    // Empate: Discord y el chat esperan a que la ruleta del overlay se pare.
    if (tieStillSpinning(prediction) && typeof prediction.resolvedAt === "number") {
      const waitMs = (prediction.resolvedAt + TIE_REVEAL_SECONDS) * 1000 - Date.now();
      if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, TIE_REVEAL_SECONDS * 1000)));
    }
    const shown = prediction;
    const now = Math.floor(Date.now() / 1000);
    if (!(await claimNotice(`bono:${id}:${bonusNotice(shown, "kick", now).estado}`))) return;

    await addStreamEvent("bono", bonusEvent(shown));
    await announceNotice((platform) => bonusNotice(shown, platform, now));
  } catch (error) {
    console.error(`[EVENTS] no se pudo avisar de la predicción ${id}:`, error);
  }
}

export async function closeStreamPrediction(id: number): Promise<void> {
  await rpc("stream_prediction_close", { p_prediction_id: id });
}

export async function cancelStreamPrediction(id: number): Promise<void> {
  await rpc("stream_prediction_cancel", { p_prediction_id: id });
}

/**
 * Pone el resultado y paga al ganador (si lo hay). Repetirlo no paga dos veces.
 * Durante el reinicio mensual no se paga: lo ganado se borraría con los saldos.
 */
export async function resolveStreamPrediction(
  id: number,
  result: Answer
): Promise<{ winnerUserId: number | null; points: number }> {
  if (await isResetBlocking()) throw new StreamPredictionError("RESET_IN_PROGRESS", 409);
  // Con el tiempo agotado y sin que nadie la haya leído, aún figura abierta.
  await autoCloseStreamPrediction();

  const data = await rpc<{ winnerUserId: number | null; points: number }>("stream_prediction_resolve", {
    p_prediction_id: id,
    p_option: result.option ?? null,
    p_number: result.number ?? null,
  });
  return { winnerUserId: data.winnerUserId ?? null, points: Number(data.points) || 0 };
}

// ───────────── voto (extensión, chat y Discord) ─────────────

/** Llama con el origen (migración 0051) y, si aún no está aplicada, sin él. */
async function rpcWithOrigin<T>(fn: string, args: Record<string, unknown>, origin: BetOrigin): Promise<T> {
  try {
    return await rpc<T>(fn, { ...args, p_origin: origin });
  } catch (error) {
    if (!(error instanceof StreamPredictionError && error.code === "NOT_AVAILABLE")) throw error;
    return rpc<T>(fn, args);
  }
}

export type StreamVote = { predictionId: number; number: number | null; unit: StreamPredictionUnit | null };

/**
 * El ÚNICO camino para votar: extensión, `!paga` del chat y bot de Discord
 * pasan por aquí. Un voto por persona, gratis y sin cambios; el segundo intento
 * falla con ALREADY_VOTED venga de donde venga. El baneo, el estado y el tiempo
 * para votar los comprueba la función SQL.
 *
 * Con `predictionId` (extensión) se vota en esa. Sin él (chat y Discord, que
 * solo mandan el número) va a la predicción de número que esté abierta.
 */
export async function voteStreamPrediction(
  userId: number,
  vote: Answer & { predictionId?: number },
  origin: BetOrigin = "web"
): Promise<StreamVote> {
  // Contra multicuentas: hay que haber visto un mínimo de directo.
  const required = await watchRequirement(userId);
  if (required !== null) throw new StreamPredictionError("MIN_WATCH", 403, { minutes: required });

  if (vote.predictionId !== undefined) {
    await rpcWithOrigin(
      "stream_prediction_vote",
      {
        p_prediction_id: vote.predictionId,
        p_user_id: userId,
        p_option: vote.option ?? null,
        p_number: vote.number ?? null,
      },
      origin
    );
    return { predictionId: vote.predictionId, number: vote.number ?? null, unit: null };
  }

  if (vote.number === undefined) throw new StreamPredictionError("INVALID_VOTE", 400);
  const data = await rpcWithOrigin<{ predictionId: number; unit: string; number: unknown }>(
    "stream_prediction_chat_vote",
    { p_user_id: userId, p_number: vote.number },
    origin
  );
  return { predictionId: Number(data.predictionId), unit: toUnit(data.unit), number: Number(data.number) };
}

// ───────────── vista previa del resultado (panel del directo) ─────────────

/**
 * Quién ganaría la predicción de número con ese resultado, sin tocar nada
 * (mismo criterio que al pagar; migración 0052). null si no ganaría nadie.
 */
export async function previewStreamPrediction(
  id: number,
  number: number
): Promise<{ name: string; origin: BetOrigin; number: number; tied: string[] | null } | null> {
  const row = await rpc<{ name?: unknown; origin?: unknown; number?: unknown; tied?: unknown } | null>("stream_prediction_preview", {
    p_prediction_id: id,
    p_number: number,
  });
  if (!row) return null;
  // Con la 0061: si hay empate, quiénes (el ganador se sortea al dar el resultado).
  const tied = Array.isArray(row.tied) && row.tied.length > 1 ? row.tied.map(String) : null;
  return { name: String(row.name ?? ""), origin: toBetOrigin(row.origin), number: Number(row.number) || 0, tied };
}

// ───────────── overlay de OBS ─────────────

type OverlayVote = { name: string; number: number; origin: BetOrigin };

/** Lo que enseña el overlay «¿Cuánto paga el bono?». */
export type StreamOverlayPrediction = {
  id: number;
  /** `cancelled` solo sale al pedirla por su id. */
  status: "open" | "closed" | "resolved" | "cancelled";
  question: string;
  unit: StreamPredictionUnit;
  winnerPoints: number;
  /** Fin del tiempo para votar (segundos Unix); null si se cierra a mano. */
  closesAt: number | null;
  votes: number;
  median: number | null;
  /** Los 10 últimos votos, del más nuevo al más viejo. */
  recent: Array<OverlayVote & { id: number }>;
  result: number | null;
  winner: OverlayVote | null;
  /** Los 5 más cerca del resultado. */
  closest: OverlayVote[];
  slot: PredictionSlot | null;
  /** Apuesta del bono en €, aunque no se haya elegido slot. */
  bet?: number | null;
  /** Empate a la misma distancia (migración 0061): todos, y quién ganó el sorteo. null sin empate. */
  tied?: Array<OverlayVote & { avatar: string | null; winner: boolean }> | null;
  /** Cuándo se dio el resultado (segundos Unix), con la 0061. */
  resolvedAt?: number | null;
};

/**
 * Con empate, el overlay enseña una ruleta (unos 6 s, más lo que tarda en
 * enterarse) antes del ganador. Durante este tiempo nadie más lo cuenta:
 * Discord, el chat, la web ni la extensión.
 */
export const TIE_REVEAL_SECONDS = 9;

/** ¿Hay que esconder aún el ganador porque la ruleta del empate sigue girando? */
export function tieStillSpinning(
  prediction: Pick<StreamOverlayPrediction, "status" | "tied" | "resolvedAt"> | null,
  now = Math.floor(Date.now() / 1000)
): boolean {
  return Boolean(
    prediction &&
      prediction.status === "resolved" &&
      prediction.tied &&
      prediction.tied.length > 1 &&
      typeof prediction.resolvedAt === "number" &&
      now - prediction.resolvedAt < TIE_REVEAL_SECONDS
  );
}

/** La misma predicción, como si aún esperara el resultado (mientras gira la ruleta). */
export function hideTieWinner(prediction: StreamOverlayPrediction | null): StreamOverlayPrediction | null {
  if (!prediction || !tieStillSpinning(prediction)) return prediction;
  return { ...prediction, status: "closed", result: null, winner: null, closest: [], tied: null };
}

/** Apuesta guardada de una predicción sin slot (la función del overlay solo la da dentro del slot). Nunca lanza. */
async function betWithoutSlot(id: number): Promise<number | null> {
  try {
    const { data } = await getSupabaseAdmin().from("stream_predictions").select("slot_bet").eq("id", id).limit(1);
    return toNumber(data?.[0]?.slot_bet);
  } catch {
    return null;
  }
}

/**
 * La predicción de número en marcha o, durante `resultSeconds`, la última
 * resuelta. Con `id`, esa predicción esté como esté (migración 0051). null si
 * no hay ninguna o falta la migración. Si se le ha acabado el tiempo, la cierra.
 */
export async function getStreamOverlayPrediction(resultSeconds = 60, id?: number): Promise<StreamOverlayPrediction | null> {
  let row: Record<string, unknown> | null;
  try {
    row = await rpc<Record<string, unknown> | null>("stream_prediction_overlay", {
      p_result_seconds: resultSeconds,
      ...(id === undefined ? {} : { p_id: id }),
    });
  } catch (error) {
    if (error instanceof StreamPredictionError && error.code === "NOT_AVAILABLE") return null;
    throw error;
  }
  if (!row) return null;
  // Al pedirla por id (para apuntar un evento) no se cierra: lo hace quien la lee de verdad.
  if (row.expired && id === undefined) await autoCloseStreamPrediction();

  const vote = (raw: unknown): OverlayVote => {
    const value = raw as { name?: unknown; number?: unknown; origin?: unknown };
    return { name: String(value?.name ?? ""), number: Number(value?.number) || 0, origin: toBetOrigin(value?.origin) };
  };
  const list = (raw: unknown) => (Array.isArray(raw) ? raw : []);
  const slot = toSlot(row.slot);
  return {
    id: Number(row.id),
    bet: slot ? slot.bet : await betWithoutSlot(Number(row.id)),
    status: row.status as StreamOverlayPrediction["status"],
    question: String(row.question ?? ""),
    unit: toUnit(row.unit),
    winnerPoints: Number(row.winnerPoints) || 0,
    closesAt: toNumber(row.closesAt),
    votes: Number(row.votes) || 0,
    median: toNumber(row.median),
    recent: list(row.recent).map((raw) => ({ id: Number((raw as { id?: unknown }).id), ...vote(raw) })),
    result: toNumber(row.result),
    winner: row.winner ? vote(row.winner) : null,
    closest: list(row.closest).map(vote),
    slot,
    tied:
      Array.isArray(row.tied) && row.tied.length > 1
        ? row.tied.map((raw) => {
            const value = raw as { avatar?: unknown; winner?: unknown };
            return {
              ...vote(raw),
              avatar: typeof value.avatar === "string" && value.avatar ? value.avatar : null,
              winner: value.winner === true,
            };
          })
        : null,
    resolvedAt: toNumber(row.resolvedAt),
  };
}
