import { NextRequest, NextResponse } from "next/server";
import type { z } from "zod";

import type { PanelUser } from "@/app/utils/auth";
import {
  CLASSIC_PREDICTION_MESSAGES,
  ClassicPredictionError,
  autoLockClassicPredictions,
  listClassicPredictionsForAdmin,
} from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import { getEconomySettings } from "@/app/utils/economy/settings";
import { getLivePlatforms } from "@/app/utils/live/status";
import { type BonusOverlay, bonusOverlay, shortCache } from "@/app/utils/overlays";
import { memoryRateLimit } from "@/app/utils/rateLimit";
import {
  STREAM_PREDICTION_MESSAGES,
  StreamPredictionError,
  getStreamOverlayPrediction,
  getStreamPredictionSettings,
} from "@/app/utils/streamPredictions";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { type PanelAction, listPanelActions, logPanelAction } from "./actions";
import { getPanelUser } from "./session";

/**
 * Panel del directo (`/directo` y `/api/directo/*`): lo que MateoZ y sus mods
 * tocan en directo. No hay lógica nueva: todo llama a las funciones que ya usan
 * el panel de admin, el chat y el Stream Deck. Aquí está el estado que pinta la
 * página y la puerta común de las acciones (sesión, freno, registro).
 *
 * Nada de lo que sale de aquí lleva datos personales: de quien vota se enseña
 * el nombre y el origen, nunca el correo, el id de Discord ni la IP. Tampoco
 * sale ninguna clave (overlays, Stream Deck, tokens).
 */
export const noStore = { "Cache-Control": "no-store" };

// ───────────── estado ─────────────

export type DirectoClassic = {
  id: number;
  estado: "abierta" | "cerrada" | "resultado";
  titulo: string;
  /** Fin del tiempo para apostar (segundos Unix), o null si se cierra a mano. */
  terminaEn: number | null;
  participantes: number;
  total: number;
  /** Letra de la opción ganadora, si ya hay resultado. */
  ganadora: string | null;
  devuelta: boolean;
  opciones: Array<{ letra: string; texto: string; puntos: number; personas: number }>;
};

export type DirectoTemplate = { id: number; titulo: string; opciones: string[] };

/** La última predicción con puntos que se abrió (para «Repetir la última»). */
export type DirectoLastClassic = { titulo: string; opciones: string[]; segundos: number | null };

export type DirectoState = {
  /** Hora del servidor (segundos Unix), para las cuentas atrás. */
  ahora: number;
  directo: { on: boolean; kick: boolean; twitch: boolean };
  /** «¿Cuánto paga el bono?»: como el overlay, más el fin del tiempo en segundos. */
  bono: BonusOverlay & { terminaEn: number | null };
  /** Predicciones con puntos en marcha (abiertas o esperando resultado) y las resueltas hace poco. */
  apuestas: DirectoClassic[];
  plantillas: DirectoTemplate[];
  /** Premio por defecto del «¿cuánto paga?» (ajustes). */
  premioBono: number;
  /** La última Classic abierta (esté como esté), o null si no hay ninguna. */
  ultima: DirectoLastClassic | null;
  lluvias: { dadoHoy: number; tope: number };
  acciones: PanelAction[];
};

/** Cuánto se sigue enseñando un resultado en el panel, en segundos. */
const RESULT_SECONDS = 15 * 60;

async function rainToday(): Promise<number> {
  const { data, error } = await getSupabaseAdmin().rpc("stream_points_given_today");
  return error ? 0 : Number(data) || 0;
}

/** Título, opciones y tiempo de la Classic abierta más reciente. */
export function lastClassic(
  items: Array<{ title: string; createdAt: number; lockMode: string; locksAt: number | null; options: Array<{ text: string }> }>
): DirectoLastClassic | null {
  const last = items.reduce<(typeof items)[number] | null>((best, p) => (!best || p.createdAt > best.createdAt ? p : best), null);
  if (!last) return null;
  const seconds =
    last.lockMode === "timer" && last.locksAt !== null ? Math.max(10, Math.round(last.locksAt - last.createdAt)) : null;
  return { titulo: last.title, opciones: last.options.map((option) => option.text), segundos: seconds };
}

async function loadState(): Promise<DirectoState> {
  const [live, bonus, classic, economy, given, acciones, bonusSettings] = await Promise.all([
    getLivePlatforms().catch(() => ({ live: false, kick: false, twitch: false })),
    getStreamOverlayPrediction(RESULT_SECONDS),
    listClassicPredictionsForAdmin(),
    getEconomySettings(),
    rainToday(),
    listPanelActions(20),
    getStreamPredictionSettings(),
  ]);
  const ahora = Math.floor(Date.now() / 1000);
  // A las de temporizador que ya han agotado su tiempo se les cierran las apuestas (y se avisa).
  await autoLockClassicPredictions(classic.items);

  const apuestas = classic.items
    .filter(
      (p) =>
        p.status === "open" ||
        p.status === "locked" ||
        (p.status === "resolved" && p.resolvedAt !== null && p.resolvedAt >= ahora - RESULT_SECONDS)
    )
    .map((p): DirectoClassic => ({
      id: p.id,
      estado: p.status === "resolved" ? "resultado" : p.votable ? "abierta" : "cerrada",
      titulo: p.title,
      terminaEn: p.status === "open" && p.votable && p.lockMode === "timer" ? p.locksAt : null,
      participantes: p.options.reduce((sum, option) => sum + option.bettors, 0),
      total: p.options.reduce((sum, option) => sum + option.pool, 0),
      ganadora: p.winnerIndex === null ? null : classicLetter(p.winnerIndex),
      devuelta: p.refunded,
      opciones: p.options.map((option, index) => ({
        letra: classicLetter(index),
        texto: option.text,
        puntos: option.pool,
        personas: option.bettors,
      })),
    }));

  return {
    ahora,
    directo: { on: live.live, kick: live.kick, twitch: live.twitch },
    bono: { ...bonusOverlay(bonus), terminaEn: bonus && bonus.status === "open" ? bonus.closesAt : null },
    apuestas,
    ultima: lastClassic(classic.items),
    premioBono: bonusSettings.winnerPoints,
    plantillas: classic.templates
      .filter((template) => template.isActive)
      .map((template) => ({ id: template.id, titulo: template.title, opciones: template.options })),
    lluvias: { dadoHoy: given, tope: economy.streamPoints.dailyCap },
    acciones,
  };
}

// El panel pregunta cada 2 segundos: una lectura por segundo como mucho, por
// muchos mods que lo tengan abierto.
// 3 s: el panel pide cada 2 s y puede haber varios mods con él abierto. Justo
// después de una acción se lee sin caché (fresh), así que no se nota.
const cachedState = shortCache(loadState, 3000);

/** El estado que pinta la página. `fresh` salta la caché (justo después de una acción). */
export function getDirectoState(fresh = false): Promise<DirectoState> {
  return fresh ? loadState() : cachedState();
}

// ───────────── puerta común de las acciones ─────────────

export const unauthorized = () =>
  NextResponse.json({ success: false, error: "UNAUTHORIZED" }, { status: 401, headers: noStore });

const fail = (error: string, status: number, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ success: false, error, ...extra }, { status, headers: noStore });

/** Una acción por segundo por usuario. */
const ACTION_RULE = { max: 1, windowSeconds: 1 };

/**
 * Errores que significan «eso ya estaba hecho» (otro mod se adelantó, doble
 * pulsación): no son un fallo, se devuelve el estado tal como está.
 */
const ALREADY_DONE = new Set([
  "ALREADY_ACTIVE",
  "PREDICTION_NOT_OPEN",
  "PREDICTION_RESOLVED",
  "PREDICTION_FINISHED",
  "PREDICTION_CLOSED",
]);

/** Para avisar de algo que no es un error de las predicciones (por ejemplo, una lluvia que no se puede dar). */
export class DirectoRefusal extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = "DirectoRefusal";
    this.status = status;
  }
}

/**
 * Monta el handler POST de una acción del panel del directo:
 *
 *   sesión (admin o mod activo) → freno de 1 por segundo → datos válidos →
 *   la acción → fila en `panel_acciones` → el estado nuevo.
 *
 * `run` devuelve lo que se apunta en el registro (sin datos personales).
 */
export function directoAction<Schema extends z.ZodType>(
  accion: string,
  schema: Schema,
  run: (input: z.output<Schema>, user: PanelUser) => Promise<Record<string, unknown>>
) {
  return async function POST(request: NextRequest): Promise<NextResponse> {
    const user = await getPanelUser(request);
    if (!user) return unauthorized();

    if (!memoryRateLimit(`directo:${user.role}:${user.username}`, ACTION_RULE)) {
      return fail("Vas muy rápido: espera un segundo.", 429);
    }

    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail(parsed.error.issues[0]?.message || "Datos no válidos", 400);

    try {
      const datos = await run(parsed.data, user);
      await logPanelAction(user, accion, datos);
      return NextResponse.json({ success: true, estado: await getDirectoState(true) }, { headers: noStore });
    } catch (error) {
      const known = error instanceof StreamPredictionError || error instanceof ClassicPredictionError;
      if (known && ALREADY_DONE.has(error.code)) {
        return NextResponse.json({ success: true, ya: true, estado: await getDirectoState(true) }, { headers: noStore });
      }
      if (error instanceof StreamPredictionError) {
        return fail(STREAM_PREDICTION_MESSAGES[error.code] ?? "No se ha podido hacer.", error.status, { code: error.code });
      }
      if (error instanceof ClassicPredictionError) {
        return fail(CLASSIC_PREDICTION_MESSAGES[error.code] ?? "No se ha podido hacer.", error.status, { code: error.code });
      }
      if (error instanceof DirectoRefusal) return fail(error.message, error.status);
      console.error(`[DIRECTO] ${accion} falló:`, error);
      return fail("Error interno del servidor", 500);
    }
  };
}
