import { classicLetter } from "@/app/utils/classicPredictions/schema";
import type { RainKind } from "@/app/utils/economy/schema";

import { announceInChat } from "./bot";

/**
 * Avisos del bot para todo el chat: lluvias y cierre o resultado de las
 * predicciones. Textos cortos y sin enlaces (en Twitch no se ponen). Los
 * textos se montan con funciones puras (`…Text`) para poder probarlos.
 */

/** 12350 → «12.350». */
export const fmtInt = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** 287.5 → «287,5»; 1250 → «1.250». Dos decimales como mucho. */
export function fmtNum(value: number): string {
  const [whole, decimals] = (Math.round(value * 100) / 100).toFixed(2).split(".");
  const trimmed = decimals.replace(/0+$/, "");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (trimmed ? `,${trimmed}` : "");
}

const people = (count: number) => (count === 1 ? "1 persona" : `${fmtInt(count)} personas`);

// ───────────── lluvias ─────────────

const RAIN_NAMES: Record<RainKind, string> = { lluvia: "Lluvia", bigwin: "Big win", maxwin: "Max win" };

export function streamPointsText(result: { kind: RainKind; points: number; recipients: number }): string {
  return `${RAIN_NAMES[result.kind]}: ${fmtInt(result.points)} puntos para ${people(result.recipients)} del chat`;
}

/** El mismo aviso tanto si se lanza con `!lluvia 50` como desde el Stream Deck. */
export function announceStreamPoints(result: { kind: RainKind; points: number; recipients: number }) {
  return announceInChat(streamPointsText(result));
}

// ───────────── predicciones Classic (se juegan puntos) ─────────────

export const classicLockedText = (total: number) => `Apuestas cerradas: ${fmtInt(total)} pts`;

export function classicResolvedText(result: {
  winnerIndex: number | null;
  winners: number;
  total: number;
  refunded: boolean;
  cancelled: boolean;
}): string {
  if (result.cancelled || result.winnerIndex === null) return classicCancelledText();
  const letter = classicLetter(result.winnerIndex);
  if (result.refunded) return `Gana la ${letter}: nadie acertó, se devuelven los puntos`;
  return `Gana la ${letter}: ${people(result.winners)} ${result.winners === 1 ? "se lleva" : "se reparten"} ${fmtInt(result.total)} pts`;
}

export const classicCancelledText = () => "Apuesta anulada: se devuelven los puntos";

// ───────────── «¿cuánto paga?» (gratis, gana quien más se acerca) ─────────────

export const streamClosedText = (votes: number) => `Votación cerrada: ${people(votes)}`;

export function streamResolvedText(result: {
  unit: string;
  result: number;
  winner: { name: string; number: number } | null;
}): string {
  const paid = `Ha pagado ${fmtNum(result.result)}${result.unit}`;
  return result.winner
    ? `${paid}: gana @${result.winner.name} con ${fmtNum(result.winner.number)}${result.unit}`
    : `${paid}: nadie participó`;
}
