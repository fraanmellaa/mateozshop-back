import type { ClassicPrediction } from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import type { StreamOverlayPrediction } from "@/app/utils/streamPredictions";

import type { ChatPlatform } from "./bot";
import { fmtInt, fmtNum, chatName } from "./format";

/**
 * Lo que dice el bot en el chat de Kick y de Twitch cuando una predicción se
 * abre, se cierra, se resuelve o se anula, y cuando cae una lluvia. Los mismos
 * momentos que avisa el bot de Discord. Módulo puro: solo monta los textos.
 *
 * En Twitch ningún texto lleva enlaces ni la dirección de la web. En Kick, al
 * abrir se añade « · Vincula tu cuenta en https://mateoz.com».
 */
export type NoticeState = "abierta" | "cerrada" | "resultado" | "anulada";
export type Notice = { estado: NoticeState; texto: string };

const LINK = " · Vincula tu cuenta en https://mateoz.com";
const link = (platform: ChatPlatform) => (platform === "kick" ? LINK : "");

const people = (count: number) => (count === 1 ? "1 persona" : `${fmtInt(count)} personas`);

/** «60 s», «90 s», «2 min»: lo que queda, redondeado a algo que se pueda leer. */
function timeLeft(seconds: number): string {
  if (seconds < 120) return `${Math.max(5, Math.round(seconds / 5) * 5)} s`;
  return `${Math.round(seconds / 60)} min`;
}

// ───────────── «¿cuánto paga el bono?» ─────────────

/** El aviso que toca para el estado en que está la predicción. `now` en segundos Unix. */
export function bonusNotice(p: StreamOverlayPrediction, platform: ChatPlatform, now: number): Notice {
  const unit = p.unit;
  if (p.status === "cancelled") return { estado: "anulada", texto: "❌ Predicción anulada." };

  if (p.status === "open") {
    const question = p.slot
      ? `¿Cuánto paga el bono de ${p.slot.name}${p.slot.bet ? ` (${fmtNum(p.slot.bet)}€)` : ""}?`
      : p.question;
    const time = p.closesAt && p.closesAt > now ? ` Tienes ${timeLeft(p.closesAt - now)}.` : "";
    return {
      estado: "abierta",
      texto:
        `🎰 ¡PREDICCIÓN ABIERTA! ${question} Escribe !paga y tu número, por ejemplo !paga 350.${time}` +
        ` Premio: ${fmtInt(p.winnerPoints)} pts al que más se acerque.${link(platform)}`,
    };
  }

  if (p.status === "closed") {
    const median = p.median === null ? "" : ` · media del chat ${fmtNum(p.median)}${unit}`;
    return {
      estado: "cerrada",
      texto: `🔒 ¡PREDICCIONES CERRADAS! ${fmtInt(p.votes)} ${p.votes === 1 ? "participante" : "participantes"}${median}. ¡Suerte!`,
    };
  }

  // Resuelta. El multiplicador solo se sabe si se indicó la apuesta del bono.
  const result = p.result ?? 0;
  const times =
    unit === "€" && p.slot?.bet && p.slot.bet > 0 ? ` (${fmtNum(Math.round((result / p.slot.bet) * 10) / 10)}x)` : "";
  const paid = `El bono ha pagado ${fmtNum(result)}${unit}${times}.`;
  if (!p.winner) return { estado: "resultado", texto: `💰 ${paid} Nadie había votado.` };
  const exact = Math.abs(p.winner.number - result) < 0.005 ? " ¡CLAVADO! 🎯" : "";
  // Empate a la misma distancia: el ganador salió por sorteo en el servidor.
  if (p.tied && p.tied.length > 1) {
    // Mismo número para todos: se dice una vez; si no (uno por arriba y otro por
    // abajo), cada uno con el suyo.
    const same = p.tied.every((vote) => vote.number === p.tied![0].number);
    const names = p.tied.map((vote) => `@${chatName(vote.name)}${same ? "" : ` (${fmtNum(vote.number)}${unit})`}`);
    const list = `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
    return {
      estado: "resultado",
      texto:
        `🎲 ¡EMPATE! ${paid} Empate entre ${list}${same ? ` con ${fmtNum(p.winner.number)}${unit}` : ""}${exact}:` +
        ` gana @${chatName(p.winner.name)} por sorteo y se lleva ${fmtInt(p.winnerPoints)} pts.`,
    };
  }
  return {
    estado: "resultado",
    texto:
      `🎉 ¡TENEMOS GANADOR! ${paid} Gana @${chatName(p.winner.name)} con ${fmtNum(p.winner.number)}${unit}${exact}` +
      ` y se lleva ${fmtInt(p.winnerPoints)} pts.`,
  };
}

// ───────────── predicción con puntos (Classic) ─────────────

export function classicNotice(p: ClassicPrediction, platform: ChatPlatform, now: number): Notice {
  if (p.status === "cancelled") {
    return { estado: "anulada", texto: "❌ Apuestas anuladas: se devuelven todos los puntos." };
  }
  const total = p.options.reduce((sum, option) => sum + option.pool, 0);

  if (p.status === "resolved") {
    if (p.winnerIndex === null) return { estado: "anulada", texto: "❌ Apuestas anuladas: se devuelven todos los puntos." };
    const letter = classicLetter(p.winnerIndex);
    const winner = p.options[p.winnerIndex];
    const winners = winner?.bettors ?? 0;
    if (p.refunded || winners === 0) {
      return { estado: "resultado", texto: `🏆 Gana la ${letter}. Nadie acertó: se devuelven los puntos.` };
    }
    return {
      estado: "resultado",
      texto:
        `🏆 ¡GANA LA ${letter}! (${winner.text}) ${people(winners)} ` +
        `${winners === 1 ? "se lleva" : "se reparten"} ${fmtInt(total)} pts.`,
    };
  }

  if (p.status === "open" && p.votable) {
    const options = p.options.map((option, index) => `${classicLetter(index)}) ${option.text}`).join(" · ");
    const time =
      p.lockMode === "timer" && p.locksAt && p.locksAt > now ? ` Tienes ${timeLeft(p.locksAt - now)}.` : "";
    return {
      estado: "abierta",
      texto: `🎲 ¡APUESTAS ABIERTAS! ${p.title} · ${options} · Apuesta con !bet A 500 (o !bet A all).${time}${link(platform)}`,
    };
  }

  return { estado: "cerrada", texto: `🔒 ¡APUESTAS CERRADAS! ${fmtInt(total)} pts en juego.` };
}

// ───────────── lluvias ─────────────

export const rainText = (points: number) =>
  `💰 ¡LLUVIA DE ${fmtInt(points)} PUNTOS para los que estáis viendo el directo!`;
