import type { ClassicPrediction, PredictionSlot } from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import type { StreamOverlayPrediction } from "@/app/utils/streamPredictions";

/**
 * Lo que leen los overlays de OBS (public/overlay/apuestas.html y bono.html).
 * Los nombres de los campos van en español porque así los esperan esas páginas.
 * Módulo puro: convierte lo que devuelve la base de datos.
 */

type OverlaySlot = { nombre: string; proveedor: string; imagen: string; apuesta: number | null } | null;

const slotOf = (slot: PredictionSlot | null): OverlaySlot =>
  slot ? { nombre: slot.name, proveedor: slot.provider, imagen: slot.image ?? "", apuesta: slot.bet } : null;

export type BetOverlay = {
  estado: "abierta" | "cerrada" | "resultado" | "nada";
  titulo?: string;
  /** Fin de la votación (ISO) si va con temporizador; si no, null. */
  termina_en?: string | null;
  participantes?: number;
  total?: number;
  /** Letra de la opción ganadora, o null si aún no hay resultado. */
  ganadora?: string | null;
  opciones?: Array<{ letra: string; texto: string; puntos: number }>;
  slot?: OverlaySlot;
};

/** Overlay de apuestas (Classic). */
export function betOverlay(prediction: ClassicPrediction | null): BetOverlay {
  if (!prediction || prediction.status === "cancelled") return { estado: "nada" };
  const estado = prediction.status === "resolved" ? "resultado" : prediction.votable ? "abierta" : "cerrada";
  return {
    estado,
    titulo: prediction.title,
    termina_en:
      estado === "abierta" && prediction.lockMode === "timer" && prediction.locksAt
        ? new Date(prediction.locksAt * 1000).toISOString()
        : null,
    participantes: prediction.options.reduce((sum, option) => sum + option.bettors, 0),
    total: prediction.options.reduce((sum, option) => sum + option.pool, 0),
    ganadora: prediction.winnerIndex === null ? null : classicLetter(prediction.winnerIndex),
    opciones: prediction.options.map((option, index) => ({
      letra: classicLetter(index),
      texto: option.text,
      puntos: option.pool,
    })),
    slot: slotOf(prediction.slot),
  };
}

export type BonusOverlay = {
  estado: "abierta" | "cerrada" | "resultado" | "nada";
  titulo?: string;
  unidad?: string;
  participantes?: number;
  premio?: number;
  mediana?: number | null;
  /** Los 10 últimos votos, del más nuevo al más viejo. */
  ultimos?: Array<{ id: number; nombre: string; numero: number }>;
  resultado?: number | null;
  ganador?: { nombre: string; numero: number } | null;
  /** Los 5 más cerca, al resolver. */
  cercanos?: Array<{ nombre: string; numero: number }>;
  slot?: OverlaySlot;
};

/** Overlay «¿Cuánto paga el bono?» (predicción del directo de tipo número). */
export function bonusOverlay(prediction: StreamOverlayPrediction | null): BonusOverlay {
  if (!prediction) return { estado: "nada" };
  const estado = prediction.status === "resolved" ? "resultado" : prediction.status === "open" ? "abierta" : "cerrada";
  return {
    estado,
    titulo: prediction.question,
    unidad: prediction.unit,
    participantes: prediction.votes,
    premio: prediction.winnerPoints,
    mediana: prediction.median,
    ultimos: prediction.recent.map((vote) => ({ id: vote.id, nombre: vote.name, numero: vote.number })),
    resultado: prediction.result,
    ganador: prediction.winner ? { nombre: prediction.winner.name, numero: prediction.winner.number } : null,
    cercanos: prediction.closest.map((vote) => ({ nombre: vote.name, numero: vote.number })),
    slot: slotOf(prediction.slot),
  };
}

/**
 * Los overlays preguntan cada 2 segundos: la respuesta se guarda un segundo por
 * instancia para que varios OBS abiertos no multipliquen las consultas.
 */
export function shortCache<T>(load: () => Promise<T>, ttlMs = 1000): () => Promise<T> {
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
