import type { ClassicPrediction, PredictionSlot } from "@/app/utils/classicPredictions";
import { type BetOrigin, classicLetter } from "@/app/utils/classicPredictions/schema";
import type { StreamOverlayPrediction } from "@/app/utils/streamPredictions";

/**
 * Segundos que los endpoints de los overlays de apuestas y bono siguen dando
 * la última predicción con resultado. El overlay de bono la enseña 15 s y se funde; el
 * margen es para que el sondeo cada 2 s no se la pierda.
 */
export const OVERLAY_RESULT_SECONDS = 30;

/**
 * Lo que leen los overlays de OBS (public/overlay/apuestas.html y bono.html) y
 * el bot de Discord (`/api/discord/estado` y los eventos `apuesta` y `bono`).
 * Los nombres de los campos van en español porque así los esperan. Módulo
 * puro: convierte lo que devuelve la base de datos.
 */

type OverlaySlot = { nombre: string; proveedor: string; imagen: string; apuesta: number | null } | null;

const slotOf = (slot: PredictionSlot | null): OverlaySlot =>
  slot ? { nombre: slot.name, proveedor: slot.provider, imagen: slot.image ?? "", apuesta: slot.bet } : null;

const iso = (seconds: number | null | undefined) => (seconds ? new Date(seconds * 1000).toISOString() : null);

export type BetOverlay = {
  estado: "abierta" | "cerrada" | "resultado" | "nada";
  /** Id de la predicción (lo usa el bot de Discord). */
  id?: number;
  titulo?: string;
  /** Fin de la votación (ISO) si va con temporizador; si no, null. */
  termina_en?: string | null;
  participantes?: number;
  total?: number;
  /** Letra de la opción ganadora, o null si aún no hay resultado. */
  ganadora?: string | null;
  opciones?: Array<{ letra: string; texto: string; puntos: number }>;
  /** Las 10 últimas jugadas, de la más nueva a la más vieja. */
  ultimas?: Array<{ id: number; nombre: string; origen: BetOrigin; letra: string; puntos: number }>;
  slot?: OverlaySlot;
};

/** Overlay de apuestas (Classic). */
export function betOverlay(prediction: ClassicPrediction | null): BetOverlay {
  if (!prediction || prediction.status === "cancelled") return { estado: "nada" };
  const estado = prediction.status === "resolved" ? "resultado" : prediction.votable ? "abierta" : "cerrada";
  return {
    estado,
    id: prediction.id,
    titulo: prediction.title,
    termina_en: estado === "abierta" && prediction.lockMode === "timer" ? iso(prediction.locksAt) : null,
    participantes: prediction.options.reduce((sum, option) => sum + option.bettors, 0),
    total: prediction.options.reduce((sum, option) => sum + option.pool, 0),
    ganadora: prediction.winnerIndex === null ? null : classicLetter(prediction.winnerIndex),
    opciones: prediction.options.map((option, index) => ({
      letra: classicLetter(index),
      texto: option.text,
      puntos: option.pool,
    })),
    ultimas: (prediction.recentBets ?? []).map((bet) => ({
      id: bet.id,
      nombre: bet.name,
      origen: bet.origin,
      letra: classicLetter(bet.option),
      puntos: bet.amount,
    })),
    slot: slotOf(prediction.slot),
  };
}

/** Una predicción anulada, en los eventos de Discord (los overlays no la enseñan). */
export type CancelledEvent = { estado: "anulada"; id: number; titulo: string };

/** Lo que va en el evento `apuesta`: lo mismo que el overlay; si se anuló, `estado: "anulada"`. */
export function betEvent(prediction: ClassicPrediction): BetOverlay | CancelledEvent {
  return prediction.status === "cancelled"
    ? { estado: "anulada", id: prediction.id, titulo: prediction.title }
    : betOverlay(prediction);
}

export type BonusOverlay = {
  estado: "abierta" | "cerrada" | "resultado" | "nada";
  /** Id de la predicción (lo usa el bot de Discord). */
  id?: number;
  titulo?: string;
  unidad?: string;
  /** Fin del tiempo para votar (ISO) mientras está abierta; null si se cierra a mano. */
  termina_en?: string | null;
  participantes?: number;
  premio?: number;
  mediana?: number | null;
  /** Los 10 últimos votos, del más nuevo al más viejo. */
  ultimos?: Array<{ id: number; nombre: string; numero: number; origen: BetOrigin }>;
  resultado?: number | null;
  ganador?: { nombre: string; numero: number } | null;
  /** Los 5 más cerca, al resolver. */
  cercanos?: Array<{ nombre: string; numero: number }>;
  slot?: OverlaySlot;
  /** Apuesta del bono en €, haya slot o no. */
  apuesta?: number | null;
  /** Empate: todos los empatados (para la ruleta) y quién ganó el sorteo. null sin empate. */
  empate?: Array<{ nombre: string; numero: number; origen: BetOrigin; avatar: string | null; gana: boolean }> | null;
};

/** Overlay «¿Cuánto paga el bono?» (predicción del directo de tipo número). */
export function bonusOverlay(prediction: StreamOverlayPrediction | null): BonusOverlay {
  if (!prediction || prediction.status === "cancelled") return { estado: "nada" };
  const estado = prediction.status === "resolved" ? "resultado" : prediction.status === "open" ? "abierta" : "cerrada";
  return {
    estado,
    id: prediction.id,
    titulo: prediction.question,
    unidad: prediction.unit,
    termina_en: estado === "abierta" ? iso(prediction.closesAt) : null,
    participantes: prediction.votes,
    premio: prediction.winnerPoints,
    mediana: prediction.median,
    ultimos: prediction.recent.map((vote) => ({
      id: vote.id,
      nombre: vote.name,
      numero: vote.number,
      origen: vote.origin,
    })),
    resultado: prediction.result,
    ganador: prediction.winner ? { nombre: prediction.winner.name, numero: prediction.winner.number } : null,
    cercanos: prediction.closest.map((vote) => ({ nombre: vote.name, numero: vote.number })),
    slot: slotOf(prediction.slot),
    apuesta: prediction.slot?.bet ?? prediction.bet ?? null,
    empate: prediction.tied
      ? prediction.tied.map((vote) => ({
          nombre: vote.name,
          numero: vote.number,
          origen: vote.origin,
          avatar: vote.avatar,
          gana: vote.winner,
        }))
      : null,
  };
}

/** Lo que va en el evento `bono`: lo mismo que el overlay; si se anuló, `estado: "anulada"`. */
export function bonusEvent(prediction: StreamOverlayPrediction): BonusOverlay | CancelledEvent {
  return prediction.status === "cancelled"
    ? { estado: "anulada", id: prediction.id, titulo: prediction.question }
    : bonusOverlay(prediction);
}

/**
 * Los overlays preguntan cada 2 segundos: la respuesta se guarda un segundo por
 * instancia para que varios OBS abiertos no multipliquen las consultas.
 */
// 2 s por defecto: con muchos overlays, espectadores y el bot pidiendo lo mismo,
// la base de datos recibe una consulta cada 2 s por instancia y no una por petición.
export function shortCache<T>(load: () => Promise<T>, ttlMs = 2000): () => Promise<T> {
  let hit: { value: T; expiresAt: number } | null = null;
  let pending: Promise<T> | null = null;
  return async () => {
    if (hit && Date.now() < hit.expiresAt) return hit.value;
    pending ??= load()
      .then((value) => {
        hit = { value, expiresAt: Date.now() + ttlMs };
        return value;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  };
}
