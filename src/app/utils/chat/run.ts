import { betOpenClassicPrediction } from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import { type StreamPointsRefusal, grantStreamPoints } from "@/app/utils/economy/rain";
import { betRefusal, voteRefusal } from "@/app/utils/predictionRefusals";
import { RATE_RULES, memoryRateLimit } from "@/app/utils/rateLimit";
import { voteStreamPrediction } from "@/app/utils/streamPredictions";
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

/**
 * Texto de la respuesta a un `!bet`, o null si no hay que decir nada. Los
 * motivos de rechazo son los mismos que da la API del bot de Discord. Lanza lo
 * que no sea un rechazo de negocio.
 */
async function betReply(context: ChatCommandContext, userId: number, command: Extract<ChatCommand, { type: "bet" }>) {
  const who = `@${context.chatterName}`;
  try {
    const bet = await betOpenClassicPrediction(userId, {
      option: command.option,
      amount: command.amount,
      all: command.all,
      requestId: chatRequestId(context.platform, context.messageId),
      origin: context.platform,
    });
    return bet.duplicate ? null : `${who} ${fmtInt(bet.added)} a la ${classicLetter(bet.option)}`;
  } catch (error) {
    let refusal = betRefusal(error, command.all ? null : command.amount);
    if (refusal?.motivo === "SALDO") {
      refusal = betRefusal(error, command.all ? null : command.amount, (await balances(userId)).points);
    }
    if (!refusal) {
      // Migración sin aplicar o algo que no es un rechazo: no se dice nada en el chat.
      if (error instanceof Error && error.name === "ClassicPredictionError") return null;
      throw error;
    }
    // A un baneado no se le contesta.
    return refusal.motivo === "BANEADO" || refusal.motivo === "NO_VINCULADO" ? null : `${who} ${refusal.mensaje}`;
  }
}

async function voteReply(context: ChatCommandContext, userId: number, number: number) {
  const who = `@${context.chatterName}`;
  try {
    const vote = await voteStreamPrediction(userId, { number }, context.platform);
    return `${who} ${fmtNum(vote.number ?? number)}${vote.unit ?? ""}`;
  } catch (error) {
    const refusal = voteRefusal(error);
    if (!refusal) {
      if (error instanceof Error && error.name === "StreamPredictionError") return null;
      throw error;
    }
    return refusal.motivo === "BANEADO" || refusal.motivo === "NO_VINCULADO" ? null : `${who} ${refusal.mensaje}`;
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
