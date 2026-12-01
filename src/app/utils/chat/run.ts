import { ClassicPredictionError, betClassicFromChat } from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import { type StreamPointsRefusal, grantStreamPoints } from "@/app/utils/economy/rain";
import { RATE_RULES, memoryRateLimit } from "@/app/utils/rateLimit";
import { StreamPredictionError, voteStreamPredictionFromChat } from "@/app/utils/streamPredictions";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { announceStreamPoints, fmtInt, fmtNum } from "./announce";
import { type ChatPlatform, replyInChat } from "./bot";
import type { ChatCommand } from "./commands";

/**
 * Ejecuta un comando del chat y contesta con el bot. Lo llaman los webhooks
 * de Kick y Twitch en segundo plano (`after`), después de responder a la
 * plataforma. Nunca lanza.
 *
 *  · `!lluvia 50`: solo el streamer o un moderador (no hace falta que estén
 *    vinculados a la tienda).
 *  · `!bet`, `!paga`, `!puntos`: cualquiera con la cuenta vinculada y sin baneo.
 *    A quien no está vinculado se le dice que se vincule.
 */
export type ChatCommandContext = {
  platform: ChatPlatform;
  messageId: string;
  chatterId: string;
  chatterName: string;
  /** Streamer o moderador. */
  authorized: boolean;
  /** Usuario de la tienda vinculado a ese chatter, si lo hay. */
  user: { id: number; is_banned: boolean } | null;
};

const RAIN_REFUSALS: Record<StreamPointsRefusal, string> = {
  DAILY_CAP: "tope diario de puntos alcanzado",
  NOT_LIVE: "solo se puede con el directo encendido",
  INVALID_AMOUNT: "esa cantidad no vale",
  TOO_FAST: "espera unos segundos",
  DISABLED: "los puntos en directo están desactivados",
  MIGRATION_MISSING: "falta aplicar la migración 0048",
};

/** Respuestas a quien no puede usar el comando: como mucho una cada 30 segundos por persona. */
const NOTICE_RULE = { max: 1, windowSeconds: 30 };

/** Id repetible para la jugada, sacado del id del mensaje del chat (8–64 caracteres seguros). */
export function chatRequestId(platform: ChatPlatform, messageId: string): string {
  const safe = `${platform}-${messageId}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64);
  return safe.length >= 8 ? safe : safe.padEnd(8, "0");
}

async function balances(userId: number): Promise<{ points: number; vip: number | null }> {
  const { data, error } = await getSupabaseAdmin()
    .from("users")
    .select("total_points, used_points, vip_points, is_verified")
    .eq("id", userId)
    .limit(1);
  let row = data?.[0] as Record<string, unknown> | undefined;
  if (error) {
    // Sin las columnas de los VIP (migración 0032) se lee solo el saldo normal.
    const fallback = await getSupabaseAdmin().from("users").select("total_points, used_points").eq("id", userId).limit(1);
    if (fallback.error) throw fallback.error;
    row = fallback.data?.[0] as Record<string, unknown> | undefined;
  }
  const points = Math.max((Number(row?.total_points) || 0) - (Number(row?.used_points) || 0), 0);
  return { points, vip: row?.is_verified ? Number(row?.vip_points) || 0 : null };
}

/** Texto de la respuesta a un `!bet`, o null si no hay que decir nada. Lanza lo que no sea un error de negocio. */
async function betReply(context: ChatCommandContext, userId: number, command: Extract<ChatCommand, { type: "bet" }>) {
  const who = `@${context.chatterName}`;
  try {
    const bet = await betClassicFromChat(userId, {
      option: command.option,
      amount: command.amount,
      all: command.all,
      requestId: chatRequestId(context.platform, context.messageId),
    });
    return bet.duplicate ? null : `${who} ${fmtInt(bet.added)} a la ${classicLetter(bet.option)}`;
  } catch (error) {
    if (!(error instanceof ClassicPredictionError)) throw error;
    switch (error.code) {
      case "NO_PREDICTION":
        return `${who} no hay ninguna apuesta abierta`;
      case "PREDICTION_CLOSED":
        return `${who} las apuestas están cerradas`;
      case "INVALID_BET":
        return `${who} esa opción no existe`;
      case "SIDE_LOCKED":
        return typeof error.extra.option === "number"
          ? `${who} ya apostaste a la ${classicLetter(error.extra.option)}: solo puedes añadir a esa`
          : `${who} ya apostaste a otra opción`;
      case "BET_OUT_OF_RANGE":
        return Number(error.extra.max) >= Number(error.extra.min)
          ? `${who} apuesta entre ${fmtInt(Number(error.extra.min))} y ${fmtInt(Number(error.extra.max))}`
          : `${who} ya has llegado al máximo de esta apuesta`;
      case "INSUFFICIENT_POINTS": {
        const { points } = await balances(userId);
        return `${who} no tienes puntos (tienes ${fmtInt(points)})`;
      }
      default:
        // Baneo, reinicio mensual, migración sin aplicar…: no se dice nada en el chat.
        return null;
    }
  }
}

async function voteReply(context: ChatCommandContext, userId: number, number: number) {
  const who = `@${context.chatterName}`;
  try {
    const vote = await voteStreamPredictionFromChat(userId, number);
    return `${who} ${fmtNum(vote.number)}${vote.unit}`;
  } catch (error) {
    if (!(error instanceof StreamPredictionError)) throw error;
    switch (error.code) {
      case "NO_PREDICTION":
        return `${who} no hay ninguna predicción abierta`;
      case "PREDICTION_CLOSED":
        return `${who} la votación está cerrada`;
      case "ALREADY_VOTED":
        return `${who} ya has puesto tu número`;
      case "INVALID_VOTE":
        return `${who} ese número no vale`;
      default:
        return null;
    }
  }
}

export async function runChatCommand(command: ChatCommand, context: ChatCommandContext): Promise<void> {
  const who = `@${context.chatterName}`;
  const chatter = `${context.platform}:${context.chatterId}`;
  try {
    if (command.type === "rain") {
      if (!context.authorized) return;
      const result = await grantStreamPoints({
        points: command.points,
        issuer: { platform: context.platform, id: context.chatterId },
        eventId: `${context.platform}:${context.messageId}`,
      });
      if (result.ok) await announceStreamPoints(result);
      else await replyInChat(context.platform, `${who} ${RAIN_REFUSALS[result.reason]}`);
      return;
    }

    // El resto son para usuarios de la tienda: sin vincular, se avisa (sin
    // enlace en Twitch); baneados, silencio.
    if (!context.user) {
      if (memoryRateLimit(`chat-notice:${chatter}`, NOTICE_RULE)) {
        const where = context.platform === "twitch" ? "en la web" : "en mateoz.com";
        await replyInChat(context.platform, `${who} vincula tu cuenta ${where}`);
      }
      return;
    }
    if (context.user.is_banned) return;
    const userId = context.user.id;

    if (command.type === "points") {
      if (!memoryRateLimit(`chat-points:${userId}`, NOTICE_RULE)) return;
      const { points, vip } = await balances(userId);
      const text = `${who} tienes ${fmtInt(points)} puntos` + (vip !== null ? ` · ${fmtInt(vip)} VIP` : "");
      await replyInChat(context.platform, text);
      return;
    }

    if (!memoryRateLimit(`prediction:${userId}`, RATE_RULES.prediction)) return;
    const reply =
      command.type === "bet" ? await betReply(context, userId, command) : await voteReply(context, userId, command.number);
    if (reply) await replyInChat(context.platform, reply);
  } catch (error) {
    console.error(`[CHAT] ${context.platform} !${command.type} falló:`, error);
  }
}
