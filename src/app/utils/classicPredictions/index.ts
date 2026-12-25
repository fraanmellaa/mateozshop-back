import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { watchRequirement } from "@/app/utils/accounts/watchTime";
import { announceNotice, claimNotice } from "@/app/utils/chat/announce";
import { classicNotice } from "@/app/utils/chat/eventTexts";
import { isResetBlocking } from "@/app/utils/economy/monthly";
import { betEvent } from "@/app/utils/overlays";
import { addStreamEvent } from "@/app/utils/streamEvents";

import {
  type BetOrigin,
  CLASSIC_MAX_OPTIONS,
  toBetOrigin,
  type ClassicLockMode,
  type ClassicSide,
  type ClassicTemplateInput,
  type CreateClassicPredictionInput,
} from "./schema";

/**
 * Predicciones (Classic): de 2 a 6 opciones, cada usuario pone puntos normales
 * a una y, cuando el admin da el resultado, el bote entero se reparte entre los
 * que acertaron en proporción a lo que puso cada uno. Anular devuelve los
 * puntos. Toda la lógica vive en las funciones SQL `classic_prediction_*`
 * (migraciones 0042 y 0049); aquí solo se llaman y se traducen sus errores.
 *
 * Con la 0049 sin aplicar todo sigue funcionando como antes, con dos opciones:
 * las lecturas montan la lista de opciones a partir de A y B, y las escrituras
 * llaman a las funciones de antes.
 *
 * La votación se cierra a mano, con temporizador o al acabar el directo. Las
 * plantillas son predicciones de serie que se abren solas en cada directo
 * (`syncClassicPredictions`).
 *
 * No confundir con `utils/streamPredictions` (voto gratis, un ganador) ni con
 * `utils/predictions` (los Pronósticos deportivos).
 */

export type ClassicStatus = "open" | "locked" | "resolved" | "cancelled";

export type ClassicOption = {
  text: string;
  /** Puntos puestos a esta opción y cuánta gente. */
  pool: number;
  bettors: number;
};

/** Slot (bono) del que va una predicción. */
export type PredictionSlot = {
  id: number;
  name: string;
  provider: string;
  image: string | null;
  /** Apuesta del bono en €, si se indicó. */
  bet: number | null;
};

/** Una jugada de las últimas (overlay de apuestas): quién, desde dónde, a qué opción y cuánto. */
export type ClassicRecentBet = { id: number; name: string; origin: BetOrigin; option: number; amount: number };

/** Una predicción tal como la devuelven las lecturas SQL. */
export type ClassicPrediction = {
  id: number;
  title: string;
  /** Las opciones, en orden (A, B, C…). */
  options: ClassicOption[];
  /** Posición de la opción ganadora, o null si aún no hay resultado. */
  winnerIndex: number | null;
  slot: PredictionSlot | null;
  /** Las 10 últimas jugadas, de la más nueva a la más vieja (solo en la lectura del overlay, migración 0051). */
  recentBets?: ClassicRecentBet[];
  // Lo de cuando solo había dos opciones: se sigue mandando a la extensión ya instalada.
  optionA: string;
  optionB: string;
  lockMode: ClassicLockMode;
  /** Fin de la votación (segundos Unix), solo con temporizador. */
  locksAt: number | null;
  status: ClassicStatus;
  /** ¿Se puede jugar ahora mismo? Ya cuenta el temporizador y si sigue el directo. */
  votable: boolean;
  winner: ClassicSide | null;
  minBet: number;
  maxBet: number;
  /** Puntos puestos a cada opción y cuánta gente. */
  poolA: number;
  poolB: number;
  bettorsA: number;
  bettorsB: number;
  paidTotal: number;
  /** Se devolvió todo: anulada, o resuelta sin nadie en la opción ganadora. */
  refunded: boolean;
  cancelReason: string | null;
  fromTemplate: boolean;
  createdAt: number;
  resolvedAt: number | null;
  cancelledAt: number | null;
};

export type ClassicMyBet = {
  side: ClassicSide;
  /** Posición de la opción a la que jugó. */
  option: number;
  amount: number;
  /** Lo cobrado (o devuelto) al terminar. */
  payout: number;
  status: "active" | "won" | "lost" | "refunded";
};

export type UserClassicPrediction = ClassicPrediction & { myBet: ClassicMyBet | null };
export type AdminClassicPrediction = ClassicPrediction & {
  createdBy: string | null;
  closedBy: string | null;
  lockedAt: number | null;
};

export type ClassicTemplate = {
  id: number;
  title: string;
  options: string[];
  optionA: string;
  optionB: string;
  minBet: number;
  maxBet: number;
  isActive: boolean;
  sortOrder: number;
};

/** Errores de negocio (códigos de RAISE EXCEPTION y motivos de las funciones SQL). */
export class ClassicPredictionError extends Error {
  code: string;
  status: number;
  extra: Record<string, unknown>;

  constructor(code: string, status: number, extra: Record<string, unknown> = {}) {
    super(code);
    this.name = "ClassicPredictionError";
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

const SQL_ERRORS: Record<string, number> = {
  INVALID_PREDICTION: 400,
  INVALID_BET: 400,
  INVALID_RESULT: 400,
  BET_OUT_OF_RANGE: 400,
  TOO_MANY_TEMPLATES: 409,
  TEMPLATE_NOT_FOUND: 404,
  PREDICTION_NOT_FOUND: 404,
  PREDICTION_CLOSED: 409,
  PREDICTION_FINISHED: 409,
  SIDE_LOCKED: 409,
  NO_PREDICTION: 404,
  PAYOUT_TOO_LARGE: 409,
  USER_NOT_FOUND: 404,
  USER_BANNED: 403,
  INSUFFICIENT_POINTS: 409,
};

/** Mensajes para el panel. */
export const CLASSIC_PREDICTION_MESSAGES: Record<string, string> = {
  NOT_AVAILABLE: "Falta aplicar la migración 0042 en Supabase.",
  MIGRATION_0049: "Para usar más de dos opciones hay que aplicar la migración 0049 en Supabase.",
  NOT_LIVE: "Esa opción solo vale con el directo encendido.",
  TOO_MANY_ACTIVE: "Hay demasiadas predicciones en marcha. Da el resultado de alguna o anúlala.",
  TOO_MANY_TEMPLATES: "Ya hay 20 predicciones de serie. Borra alguna antes de crear otra.",
  TEMPLATE_NOT_FOUND: "Esa predicción de serie ya no existe.",
  RESET_IN_PROGRESS: "Hay un reinicio mensual en curso. Vuelve a intentarlo cuando termine.",
  INVALID_PREDICTION: "Revisa la pregunta, las opciones (de 2 a 6, sin repetir) y los límites de puntos.",
  INVALID_RESULT: "Elige cuál de las opciones ha ganado.",
  PREDICTION_NOT_FOUND: "Esa predicción ya no existe.",
  PREDICTION_FINISHED: "Esa predicción ya está terminada.",
  PAYOUT_TOO_LARGE: "El premio de algún usuario es demasiado grande para pagarlo. Anula la predicción.",
};

/** ¿El error dice que la migración 0042 todavía no está aplicada? */
function isMissingMigration(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const message = String(error.message || "");
  return (
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    error.code === "42883" ||
    error.code === "42P01" ||
    /could not find the (function|table)/i.test(message) ||
    /(function|relation) .*classic_prediction.* does not exist/i.test(message)
  );
}

async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabaseAdmin().rpc(fn, args);
  if (error) {
    if (isMissingMigration(error)) throw new ClassicPredictionError("NOT_AVAILABLE", 503);
    const message = String(error.message || "").trim();
    if (message in SQL_ERRORS) {
      // BET_OUT_OF_RANGE trae en DETAIL «mínimo:máximo» que aún puede poner;
      // SIDE_LOCKED, la posición de la opción a la que ya jugó.
      const details = String(error.details || "");
      const range = message === "BET_OUT_OF_RANGE" ? /^(\d+):(\d+)$/.exec(details) : null;
      const locked = message === "SIDE_LOCKED" && /^\d$/.test(details) ? { option: Number(details) } : {};
      throw new ClassicPredictionError(
        message,
        SQL_ERRORS[message],
        range ? { min: Number(range[1]), max: Number(range[2]) } : locked
      );
    }
    throw new Error(`Classic prediction RPC ${fn} failed: ${message || "unknown error"}`);
  }
  return data as T;
}

const isNotAvailable = (error: unknown) =>
  error instanceof ClassicPredictionError && error.code === "NOT_AVAILABLE";

/**
 * Llama a la función de la 0049 y, si aún no existe, a la de antes (solo vale
 * para dos opciones: `legacy` es null cuando la petición necesita la 0049).
 */
async function rpcWithLegacy<T>(
  fn: string,
  args: Record<string, unknown>,
  legacy: { fn: string; args: Record<string, unknown> } | null
): Promise<T> {
  try {
    return await rpc<T>(fn, args);
  } catch (error) {
    if (!isNotAvailable(error)) throw error;
    if (!legacy) throw new ClassicPredictionError("MIGRATION_0049", 503);
    return rpc<T>(legacy.fn, legacy.args);
  }
}

/**
 * Jugada con su origen (migración 0051). Si la 0051 aún no está, se juega igual
 * sin apuntar el origen; y si tampoco está la 0049, con la función de antes.
 */
async function rpcWithOrigin<T>(
  fn: string,
  args: Record<string, unknown>,
  origin: BetOrigin,
  legacy: { fn: string; args: Record<string, unknown> } | null
): Promise<T> {
  try {
    return await rpc<T>(fn, { ...args, p_origin: origin });
  } catch (error) {
    if (!isNotAvailable(error)) throw error;
    return rpcWithLegacy<T>(fn, args, legacy);
  }
}

const sideOf = (option: number) => String.fromCharCode(97 + option) as ClassicSide;

// ───────────── directo: predicciones de serie ─────────────

/**
 * Abre las predicciones de serie que falten en el directo en curso. Barata y
 * repetible; la llaman la sincronización del directo y las lecturas. Nunca
 * lanza: un fallo aquí no puede tumbar a quien la llama.
 */
export async function syncClassicPredictions(): Promise<number> {
  let opened = 0;
  try {
    opened = Number(await rpc<number>("classic_prediction_sync")) || 0;
  } catch (error) {
    if (!isNotAvailable(error)) console.error("[CLASSIC] No se pudieron abrir las predicciones de serie:", error);
    return 0;
  }
  if (opened > 0) {
    // Las recién abiertas son las últimas: se avisa al bot de Discord de cada una.
    const { data, error } = await getSupabaseAdmin()
      .from("classic_predictions")
      .select("id")
      .eq("status", "open")
      .order("id", { ascending: false })
      .limit(opened);
    if (error) console.error("[CLASSIC] No se pudieron leer las predicciones de serie recién abiertas:", error.message);
    for (const row of (data ?? []).reverse()) await emitBetEvent(Number(row.id));
  }
  return opened;
}

// ───────────── lecturas ─────────────

function normalizeSlot(raw: unknown): PredictionSlot | null {
  const slot = raw as Partial<PredictionSlot> | null;
  if (!slot || !slot.name) return null;
  return {
    id: Number(slot.id),
    name: String(slot.name),
    provider: String(slot.provider ?? ""),
    image: slot.image ? String(slot.image) : null,
    bet: slot.bet === null || slot.bet === undefined ? null : Number(slot.bet),
  };
}

/**
 * Deja la predicción con números (los botes llegan como bigint) y con la lista
 * de opciones: si la lectura es de antes de la 0049, la monta con A y B.
 */
export function normalizeClassic<T extends ClassicPrediction>(row: T): T {
  const poolA = Number(row.poolA) || 0;
  const poolB = Number(row.poolB) || 0;
  const options: ClassicOption[] = Array.isArray(row.options)
    ? row.options.slice(0, CLASSIC_MAX_OPTIONS).map((option) => ({
        text: String(option.text ?? ""),
        pool: Number(option.pool) || 0,
        bettors: Number(option.bettors) || 0,
      }))
    : [
        { text: String(row.optionA ?? ""), pool: poolA, bettors: Number(row.bettorsA) || 0 },
        { text: String(row.optionB ?? ""), pool: poolB, bettors: Number(row.bettorsB) || 0 },
      ];
  const winnerIndex =
    typeof row.winnerIndex === "number" ? row.winnerIndex : row.winner ? row.winner.charCodeAt(0) - 97 : null;
  return {
    ...row,
    id: Number(row.id),
    options,
    winnerIndex,
    slot: normalizeSlot(row.slot),
    ...(Array.isArray(row.recentBets)
      ? {
          recentBets: row.recentBets.map((bet) => ({
            id: Number(bet.id),
            name: String(bet.name ?? ""),
            origin: toBetOrigin(bet.origin),
            option: Number(bet.option) || 0,
            amount: Number(bet.amount) || 0,
          })),
        }
      : {}),
    poolA,
    poolB,
    paidTotal: Number(row.paidTotal) || 0,
  };
}

function normalizeMyBet(bet: ClassicMyBet | null): ClassicMyBet | null {
  if (!bet) return null;
  return { ...bet, option: typeof bet.option === "number" ? bet.option : bet.side.charCodeAt(0) - 97 };
}

function normalizeTemplate(template: ClassicTemplate): ClassicTemplate {
  return {
    ...template,
    id: Number(template.id),
    options: Array.isArray(template.options) ? template.options.map(String) : [template.optionA, template.optionB],
  };
}

/**
 * Lo que enseña la extensión: las predicciones en marcha y las terminadas hace
 * poco, con la jugada del usuario. `now` es la hora del servidor (para la
 * cuenta atrás). Sin la migración, lista vacía.
 */
export async function listClassicPredictionsForUser(userId: number): Promise<{
  now: number;
  live: boolean;
  items: UserClassicPrediction[];
}> {
  await syncClassicPredictions();
  try {
    const data = await rpc<{ now: number; live: boolean; items: UserClassicPrediction[] }>(
      "classic_prediction_user_list",
      { p_user_id: userId }
    );
    return {
      now: Number(data.now),
      live: Boolean(data.live),
      items: (data.items ?? []).map((item) => ({ ...normalizeClassic(item), myBet: normalizeMyBet(item.myBet) })),
    };
  } catch (error) {
    if (isNotAvailable(error)) return { now: Math.floor(Date.now() / 1000), live: false, items: [] };
    throw error;
  }
}

/** Listado del panel. `available: false` si la migración 0042 no está aplicada. */
export async function listClassicPredictionsForAdmin(): Promise<{
  available: boolean;
  now: number;
  live: boolean;
  templates: ClassicTemplate[];
  items: AdminClassicPrediction[];
}> {
  await syncClassicPredictions();
  try {
    const data = await rpc<{
      now: number;
      live: boolean;
      templates: ClassicTemplate[];
      items: AdminClassicPrediction[];
    }>("classic_prediction_admin_list", { p_limit: 40 });
    return {
      available: true,
      now: Number(data.now),
      live: Boolean(data.live),
      templates: (data.templates ?? []).map(normalizeTemplate),
      items: (data.items ?? []).map(normalizeClassic),
    };
  } catch (error) {
    if (isNotAvailable(error)) {
      return { available: false, now: Math.floor(Date.now() / 1000), live: false, templates: [], items: [] };
    }
    throw error;
  }
}

// ───────────── plantillas ─────────────

/** Crea (id null) o edita una predicción de serie. */
export async function saveClassicTemplate(id: number | null, input: ClassicTemplateInput): Promise<{ id: number }> {
  const common = {
    p_id: id,
    p_title: input.title,
    p_min_bet: input.minBet,
    p_max_bet: input.maxBet,
    p_is_active: input.isActive,
    p_sort_order: input.sortOrder ?? 0,
  };
  const saved = await rpcWithLegacy<number>(
    "classic_prediction_template_save_options",
    { ...common, p_options: input.options },
    input.options.length === 2
      ? {
          fn: "classic_prediction_template_save",
          args: { ...common, p_option_a: input.options[0], p_option_b: input.options[1] },
        }
      : null
  );
  return { id: Number(saved) };
}

/** Borra una predicción de serie. Las ya abiertas a partir de ella siguen su curso. */
export async function deleteClassicTemplate(id: number): Promise<void> {
  const { error } = await getSupabaseAdmin().from("classic_prediction_templates").delete().eq("id", id);
  if (error) {
    if (isMissingMigration(error)) throw new ClassicPredictionError("NOT_AVAILABLE", 503);
    throw error;
  }
}

// ───────────── acciones del admin ─────────────

/**
 * Abre una predicción ahora. Las que se cierran «al acabar el directo» exigen
 * directo; con `allowOffline` (solo el admin, para probar) sin directo se abre
 * igual, para cerrarla a mano.
 */
export async function createClassicPrediction(
  input: CreateClassicPredictionInput,
  admin: string,
  options: { allowOffline?: boolean } = {}
): Promise<{ id: number }> {
  if (await isResetBlocking()) throw new ClassicPredictionError("RESET_IN_PROGRESS", 409);

  const create = (lockMode: ClassicLockMode) => {
    const common = {
      p_title: input.title,
      p_lock_mode: lockMode,
      p_seconds: lockMode === "timer" ? (input.seconds ?? null) : null,
      p_min_bet: input.minBet,
      p_max_bet: input.maxBet,
      p_admin: admin,
    };
    return rpcWithLegacy<{ ok: boolean; id?: number; reason?: string }>(
      "classic_prediction_create_options",
      { ...common, p_options: input.options },
      input.options.length === 2
        ? { fn: "classic_prediction_create", args: { ...common, p_option_a: input.options[0], p_option_b: input.options[1] } }
        : null
    );
  };
  let result = await create(input.lockMode);
  if (!result.ok && result.reason === "NOT_LIVE" && input.lockMode === "stream" && options.allowOffline) {
    result = await create("manual");
  }
  if (!result.ok || !result.id) {
    throw new ClassicPredictionError(result.reason || "INVALID_PREDICTION", 409);
  }
  const id = Number(result.id);
  await setPredictionSlot("classic_predictions", id, input.slotId ?? null, input.slotBet ?? null);
  return { id };
}

/** Cierra la votación: ya no se puede jugar; queda esperando el resultado. */
export async function lockClassicPrediction(id: number, admin: string): Promise<void> {
  await rpc("classic_prediction_lock", { p_prediction_id: id, p_admin: admin });
}

/** Anula la predicción y devuelve a cada uno lo que puso. */
export async function cancelClassicPrediction(
  id: number,
  admin: string
): Promise<{ refunded: number; duplicate: boolean }> {
  const data = await rpc<{ refunded: number; duplicate?: boolean }>("classic_prediction_cancel", {
    p_prediction_id: id,
    p_admin: admin,
    p_reason: "admin",
  });
  return { refunded: Number(data.refunded) || 0, duplicate: Boolean(data.duplicate) };
}

/**
 * Da el resultado y reparte el bote entre los que acertaron. Repetirlo no paga
 * dos veces. Durante el reinicio mensual no se paga: lo ganado se borraría.
 */
export async function resolveClassicPrediction(
  id: number,
  /** Posición de la opción ganadora (0 = A). */
  option: number,
  admin: string
): Promise<{
  winner: ClassicSide | null;
  winnerIndex: number | null;
  paid: number;
  winners: number;
  /** Bote total que se jugó. */
  total: number;
  refunded: boolean;
  cancelled: boolean;
  duplicate: boolean;
}> {
  if (await isResetBlocking()) throw new ClassicPredictionError("RESET_IN_PROGRESS", 409);

  const data = await rpcWithLegacy<{
    winner: ClassicSide | null;
    winnerIndex?: number | null;
    paid: number;
    winners?: number;
    total?: number;
    refunded: boolean;
    cancelled?: boolean;
    duplicate?: boolean;
  }>(
    "classic_prediction_resolve_option",
    { p_prediction_id: id, p_winner: option, p_admin: admin },
    option <= 1
      ? { fn: "classic_prediction_resolve", args: { p_prediction_id: id, p_winner: sideOf(option), p_admin: admin } }
      : null
  );
  return {
    winner: data.winner ?? null,
    winnerIndex: typeof data.winnerIndex === "number" ? data.winnerIndex : data.winner ? data.winner.charCodeAt(0) - 97 : null,
    paid: Number(data.paid) || 0,
    winners: Number(data.winners) || 0,
    total: Number(data.total) || 0,
    refunded: Boolean(data.refunded),
    cancelled: Boolean(data.cancelled),
    duplicate: Boolean(data.duplicate),
  };
}

/**
 * Reinicio mensual: anula todas las que sigan sin resultado y devuelve los
 * puntos ANTES de poner los saldos a cero. Sin la migración no hay nada que anular.
 */
export async function cancelOpenClassicPredictions(reason = "monthly_reset"): Promise<number> {
  try {
    return Number(await rpc<number>("classic_prediction_cancel_all", { p_reason: reason })) || 0;
  } catch (error) {
    if (isNotAvailable(error)) return 0;
    throw error;
  }
}

// ───────────── jugada (extensión y chat) ─────────────

/**
 * Pone puntos a una opción (se descuentan al momento). La primera jugada fija
 * la opción; después solo se puede añadir a la misma. El baneo, el saldo y si
 * la votación sigue abierta los comprueba la función SQL. `origin` dice desde
 * dónde se juega (se enseña en el overlay).
 */
export async function betClassicPrediction(
  userId: number,
  /** `option`: posición de la opción (0 = A). */
  input: { predictionId: number; option: number; amount: number; requestId: string; origin?: BetOrigin }
): Promise<{ balance: number }> {
  if (await isResetBlocking()) throw new ClassicPredictionError("GAMES_PAUSED", 409);
  // Contra multicuentas: hay que haber visto un mínimo de directo.
  const required = await watchRequirement(userId);
  if (required !== null) throw new ClassicPredictionError("MIN_WATCH", 403, { minutes: required });

  const common = {
    p_user_id: userId,
    p_prediction_id: input.predictionId,
    p_amount: input.amount,
    p_request_id: input.requestId,
  };
  const data = await rpcWithOrigin<{ balance: number }>(
    "classic_prediction_bet_option",
    { ...common, p_option: input.option, p_all: false },
    input.origin ?? "web",
    input.option <= 1 ? { fn: "classic_prediction_bet", args: { ...common, p_side: sideOf(input.option) } } : null
  );
  return { balance: Number(data.balance) || 0 };
}

export type OpenBetResult = {
  predictionId: number;
  option: number;
  /** Lo que ha puesto con esta jugada y lo que lleva en total. */
  added: number;
  amount: number;
  balance: number;
  /** La misma petición llegó dos veces: no se ha cobrado otra vez. */
  duplicate: boolean;
};

/**
 * Si hay más de una Classic abierta, el título de `id` (para decir en el chat y
 * en Discord a cuál ha ido la jugada); con una sola, null. Nunca lanza.
 */
export async function classicTitleIfSeveralOpen(id: number): Promise<string | null> {
  try {
    const { data, error } = await getSupabaseAdmin().from("classic_predictions").select("id, title").eq("status", "open");
    if (error || !data || data.length < 2) return null;
    const row = (data as Array<{ id: number; title: string }>).find((p) => Number(p.id) === id);
    return row?.title ?? null;
  } catch {
    return null;
  }
}

/**
 * Jugada sin decir a qué predicción (`!bet A 500` en el chat, el bot de
 * Discord): va a la última abierta en la que aún se puede jugar. Mismas reglas
 * que desde la extensión. `requestId` sale del id del mensaje o de la
 * interacción: un reintento no cobra dos veces. Con `all` se pone todo el saldo
 * (como mucho, hasta el máximo de la predicción).
 */
export async function betOpenClassicPrediction(
  userId: number,
  input: { option: number; amount: number | null; all: boolean; requestId: string; origin: BetOrigin }
): Promise<OpenBetResult> {
  if (await isResetBlocking()) throw new ClassicPredictionError("GAMES_PAUSED", 409);
  // Contra multicuentas: hay que haber visto un mínimo de directo.
  const required = await watchRequirement(userId);
  if (required !== null) throw new ClassicPredictionError("MIN_WATCH", 403, { minutes: required });

  const data = await rpcWithOrigin<Record<string, unknown>>(
    "classic_prediction_chat_bet",
    {
      p_user_id: userId,
      p_option: input.option,
      p_amount: input.all ? null : input.amount,
      p_request_id: input.requestId,
      p_all: input.all,
    },
    input.origin,
    null
  );
  return {
    predictionId: Number(data.predictionId),
    option: Number(data.option),
    added: Number(data.added) || 0,
    amount: Number(data.amount) || 0,
    balance: Number(data.balance) || 0,
    duplicate: Boolean(data.duplicate),
  };
}

// ───────────── overlay de OBS ─────────────

/**
 * La predicción que enseña el overlay de apuestas: en la que se puede jugar
 * ahora; si no hay, la última resuelta (durante `resultSeconds`); si no, la que
 * espera resultado. Con `id`, esa predicción esté como esté (migración 0051).
 * null si no hay ninguna o falta la migración.
 */
export async function getClassicOverlayPrediction(resultSeconds = 60, id?: number): Promise<ClassicPrediction | null> {
  try {
    const row = await rpc<ClassicPrediction | null>("classic_prediction_overlay", {
      p_result_seconds: resultSeconds,
      ...(id === undefined ? {} : { p_id: id }),
    });
    const prediction = row ? normalizeClassic(row) : null;
    if (prediction && id === undefined) await autoLockClassicPredictions([prediction]);
    return prediction;
  } catch (error) {
    if (isNotAvailable(error)) return null;
    throw error;
  }
}

/**
 * Cierre automático: a una predicción con temporizador que ya ha agotado su
 * tiempo se le cierran las apuestas de verdad (hasta ahora solo dejaba de
 * admitirlas) y se avisa, una sola vez, igual que si se cerrara a mano. Lo
 * llaman las lecturas (overlay, panel del directo). Nunca lanza.
 */
export async function autoLockClassicPredictions(items: ClassicPrediction[]): Promise<void> {
  for (const p of items) {
    if (p.status !== "open" || p.votable || p.lockMode !== "timer") continue;
    try {
      await rpc("classic_prediction_lock", { p_prediction_id: p.id, p_admin: "auto" });
      p.status = "locked";
      await emitBetEvent(p.id);
    } catch (error) {
      console.error(`[CLASSIC] no se pudo cerrar la predicción ${p.id} al acabar el tiempo:`, error);
    }
  }
}

/**
 * Avisa de cómo está ahora una predicción con puntos (abierta, cerrada, con
 * resultado o anulada): apunta el evento `apuesta` para el bot de Discord y lo
 * dice en el chat de Kick y de Twitch. Es el ÚNICO sitio desde el que se avisa
 * y cada estado se avisa una sola vez. Nunca lanza.
 */
export async function emitBetEvent(id: number): Promise<void> {
  try {
    let prediction: ClassicPrediction | null = await getClassicOverlayPrediction(60, id);
    // Sin la migración 0051 no se puede pedir por id: se busca en el listado del panel.
    if (!prediction) prediction = await getClassicPrediction(id);
    if (!prediction) return;
    const shown = prediction;
    const now = Math.floor(Date.now() / 1000);
    if (!(await claimNotice(`apuesta:${id}:${classicNotice(shown, "kick", now).estado}`))) return;

    await addStreamEvent("apuesta", betEvent(shown));
    await announceNotice((platform) => classicNotice(shown, platform, now));
  } catch (error) {
    console.error(`[EVENTS] no se pudo avisar de la predicción ${id}:`, error);
  }
}

/** Una predicción por su id, sacada del listado del panel. */
export async function getClassicPrediction(id: number): Promise<AdminClassicPrediction | null> {
  const { items } = await listClassicPredictionsForAdmin();
  return items.find((item) => item.id === id) ?? null;
}

// ───────────── slot de una predicción ─────────────

/**
 * Guarda el slot (y la apuesta) de una predicción recién abierta. Va aparte de
 * la función que la crea: si falta la migración 0049 (no existe la columna) la
 * predicción se abre igual, solo que sin slot.
 */
export async function setPredictionSlot(
  table: "classic_predictions" | "stream_predictions",
  id: number,
  slotId: number | null,
  slotBet: number | null
): Promise<void> {
  // Sin slot también se guarda la apuesta (el overlay del bono la enseña igual).
  if (slotId === null && slotBet === null) return;
  const values = slotId === null ? { slot_bet: slotBet } : { slot_id: slotId, slot_bet: slotBet };
  const { error } = await getSupabaseAdmin().from(table).update(values).eq("id", id);
  if (error) console.error(`[PREDICTIONS] no se pudo guardar el slot de la predicción ${id}:`, error.message);
}
