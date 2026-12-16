import {
  type ClassicPrediction,
  betOpenClassicPrediction,
  classicTitleIfSeveralOpen,
  emitBetEvent,
  getClassicOverlayPrediction,
  lockClassicPrediction,
} from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import { getMonthlyLeaderboard } from "@/app/utils/economy/leaderboard";
import { type StreamPointsRefusal, grantStreamPoints } from "@/app/utils/economy/rain";
import { adMonth } from "@/app/utils/economy/time";
import { betRefusal, voteRefusal } from "@/app/utils/predictionRefusals";
import { getProducts } from "@/app/utils/products";
import { RATE_RULES, memoryRateLimit } from "@/app/utils/rateLimit";
import {
  type StreamOverlayPrediction,
  closeStreamPrediction,
  emitBonusEvent,
  getStreamOverlayPrediction,
  voteStreamPrediction,
} from "@/app/utils/streamPredictions";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { announceStreamPoints } from "./announce";
import { type ChatPlatform, type ReplyOptions, replyInChat } from "./bot";
import type { ChatCommand } from "./commands";
import { chatName, fmtClock, fmtInt, fmtNum } from "./format";
import { textCommandReply, textCommandsHelp } from "./textCommands";

/**
 * Ejecuta un comando del chat y contesta con el bot. Lo llaman los webhooks
 * de Kick y Twitch en segundo plano (`after`), después de responder a la
 * plataforma. Nunca lanza.
 *
 *  · `!lluvia 50`: solo el streamer. `!cerrar`: el streamer o un moderador
 *    (la insignia llega en el mensaje; no hace falta que estén vinculados a la
 *    tienda). Si los escribe otra persona, se ignoran sin contestar.
 *  · `!puja`, `!top`, `!comandos`, `!prediccion` (sin número) y los comandos
 *    de texto (`!bonos`, `!discord`…): cualquiera.
 *  · `!bet`, `!paga`, `!puntos`: cualquiera con la cuenta vinculada y sin baneo.
 *    A quien no está vinculado se le dice que se vincule.
 *
 * Ningún comando tiene lógica propia: todos llaman a las mismas funciones que
 * la web, la extensión, el panel y el bot de Discord. Al bot le toca una
 * respuesta por persona cada 30 segundos, como mucho.
 *
 * Sin directo el bot solo contesta a las consultas (`!comandos`, `!puntos`,
 * `!top`, `!puja`, `!prediccion`). La `!lluvia` del streamer vale también sin
 * directo (sale la animación, sin aviso). Lo demás que da o mueve puntos sigue
 * siendo solo en directo.
 */
export type ChatCommandContext = {
  platform: ChatPlatform;
  messageId: string;
  chatterId: string;
  chatterName: string;
  /** Streamer o moderador. */
  authorized: boolean;
  /** El dueño del canal: sus `!lluvia` valen también sin directo. */
  streamer?: boolean;
  /** Usuario de la tienda vinculado a ese chatter, si lo hay. */
  user: { id: number; is_banned: boolean; adult?: boolean } | null;
};

const RAIN_REFUSALS: Record<StreamPointsRefusal, string> = {
  DAILY_CAP: "tope diario de puntos alcanzado",
  NOT_LIVE: "Las lluvias solo funcionan en directo",
  INVALID_AMOUNT: "esa cantidad no vale",
  TOO_FAST: "espera unos segundos",
  DISABLED: "los puntos en directo están desactivados",
  MIGRATION_MISSING: "falta aplicar la migración 0048",
};

/** El bot contesta a cada persona como mucho una vez cada 30 segundos. */
const REPLY_RULE = { max: 1, windowSeconds: 30 };

/** Contesta a quien escribió el comando, si no se le ha contestado ya en los últimos 30 segundos. */
async function reply(context: ChatCommandContext, text: string, options: ReplyOptions = {}): Promise<void> {
  if (!memoryRateLimit(`chat-reply:${context.platform}:${context.chatterId}`, REPLY_RULE)) return;
  await replyInChat(context.platform, text, options);
}

/**
 * Las consultas (!comandos, !puntos, !top, !puja, !prediccion) se contestan
 * también sin directo, igual que !bet y !paga (se puede apostar sin directo
 * mientras la predicción siga abierta). !lluvia y los avisos de lluvias y
 * predicciones, solo con directo.
 */
const QUERY = { sinDirecto: true };

/** En Kick se puede poner la web; en Twitch, nunca. */
const site = (platform: ChatPlatform) => (platform === "kick" ? " · https://mateoz.com" : "");

// ───────────── textos de !puja, !top y !comandos (puros, para probarlos) ─────────────

export type AuctionInfo = {
  name: string;
  bid: number;
  bidder: string | null;
  minBid: number;
  /** Segundos que faltan para que cierre. */
  left: number;
};

export function auctionText(auction: AuctionInfo | null, platform: ChatPlatform): string {
  if (!auction) return "Ahora no hay ninguna puja abierta";
  const state = auction.bidder
    ? `${fmtInt(auction.bid)} pts, va ganando @${chatName(auction.bidder)}`
    : `sin pujas todavía, puja mínima ${fmtInt(auction.minBid)} pts`;
  return `Se puja por ${auction.name}: ${state}, cierra en ${fmtClock(auction.left)}${site(platform)}`;
}

export function topText(entries: Array<{ position: number; username: string; points: number }>): string {
  if (entries.length === 0) return "Todavía no hay top este mes";
  return `Top del mes: ${entries.map((e) => `${e.position}. @${chatName(e.username)} ${fmtInt(e.points)}`).join(" · ")}`;
}

/** !comandos en esa plataforma (en Twitch, sin los de casinos mientras no se permitan). */
export const commandsText = (platform: ChatPlatform) =>
  `!puntos · !prediccion · !paga 350 · !bet A 500 · !puja · !top · ${textCommandsHelp(platform)}`;
export const COMMANDS_TEXT = commandsText("kick");

/**
 * `!prediccion` (sin número): qué hay abierto ahora, sin votar ni apostar nada.
 * Primero el «¿cuánto paga?» y luego la predicción con puntos, si hay las dos.
 */
export function predictionInfoText(
  bonus: Pick<StreamOverlayPrediction, "status" | "question" | "slot" | "closesAt"> | null,
  classic: Pick<ClassicPrediction, "status" | "votable" | "title" | "options"> | null,
  now: number
): string {
  const parts: string[] = [];
  if (bonus && (bonus.status === "open" || bonus.status === "closed")) {
    const question = bonus.slot
      ? `¿Cuánto paga el bono de ${bonus.slot.name}${bonus.slot.bet ? ` (${fmtNum(bonus.slot.bet)}€)` : ""}?`
      : bonus.question;
    if (bonus.status === "open") {
      const left = bonus.closesAt && bonus.closesAt > now ? ` Quedan ${fmtClock(bonus.closesAt - now)}.` : "";
      parts.push(`Predicción abierta: ${question} Vota con !paga y tu número, por ejemplo !paga 350.${left}`);
    } else {
      parts.push(`Predicción cerrada: ${question} Falta el resultado.`);
    }
  }
  if (classic && (classic.status === "open" || classic.status === "locked")) {
    if (classic.status === "open" && classic.votable) {
      const options = classic.options.map((option, index) => `${classicLetter(index)}) ${option.text}`).join(" · ");
      parts.push(`Apuestas abiertas: ${classic.title} · ${options} · Apuesta con !bet A 500`);
    } else {
      parts.push(`Apuestas cerradas: ${classic.title} · Falta el resultado.`);
    }
  }
  return parts.length ? parts.join(" · ") : "Ahora no hay ninguna predicción abierta";
}

/** La puja en marcha que cierra antes, o null si no hay ninguna (igual en Kick y Twitch). */
async function currentAuction(): Promise<AuctionInfo | null> {
  const now = Math.floor(Date.now() / 1000);
  const [next] = (await getProducts())
    .filter(
      (p) =>
        (p.auction_status === "in_progress" || p.auction_status === "finalizing") &&
        p.auction_ends_at !== null &&
        p.auction_ends_at > now
    )
    .sort((a, b) => (a.auction_ends_at ?? 0) - (b.auction_ends_at ?? 0));
  if (!next) return null;
  return {
    name: next.name,
    bid: Number(next.current_bid) || 0,
    bidder: next.current_bidder_name ?? null,
    minBid: Number(next.min_next_bid) || 0,
    left: (next.auction_ends_at ?? now) - now,
  };
}

/**
 * `!cerrar`: cierra la predicción que esté abierta, la que sea. Si hay un
 * «¿cuánto paga?» abierto, ese; si no, la predicción con puntos en la que se
 * está apostando. El aviso de «cerradas» sale por el camino de siempre.
 */
async function closeOpenPrediction(context: ChatCommandContext): Promise<void> {
  const bonus = await getStreamOverlayPrediction();
  if (bonus?.status === "open") {
    await closeStreamPrediction(bonus.id);
    await emitBonusEvent(bonus.id);
    return;
  }
  const classic = await getClassicOverlayPrediction();
  if (classic?.status === "open" && classic.votable) {
    await lockClassicPrediction(classic.id, `chat:${context.chatterName}`.slice(0, 60));
    await emitBetEvent(classic.id);
    return;
  }
  await reply(context, `@${context.chatterName} no hay ninguna predicción abierta`);
}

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
    if (bet.duplicate) return null;
    // Con varias abiertas, se dice a cuál ha ido (siempre la más nueva).
    const title = await classicTitleIfSeveralOpen(bet.predictionId);
    return `${who} ${fmtInt(bet.added)} a la ${classicLetter(bet.option)}` + (title ? ` («${title.slice(0, 60)}»)` : "");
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
  try {
    // Solo el streamer (MateoZ): las lluvias no las lanzan los mods, igual que
    // en el panel del directo. A los demás no se les contesta.
    if (command.type === "rain") {
      if (context.streamer !== true) return;
      const result = await grantStreamPoints({
        points: command.points,
        issuer: { platform: context.platform, id: context.chatterId },
        eventId: `${context.platform}:${context.messageId}`,
        allowOffline: context.streamer === true,
      });
      // Sin directo (solo el streamer) sale la animación, sin aviso en el chat.
      if (result.ok) {
        if (result.live) await announceStreamPoints(result);
      }
      // Sin directo se le dice (también sin directo, claro); el resto de rechazos solo pasan en directo.
      else if (result.reason === "NOT_LIVE") await reply(context, RAIN_REFUSALS.NOT_LIVE, QUERY);
      else await reply(context, `${who} ${RAIN_REFUSALS[result.reason]}`);
      return;
    }
    if (command.type === "close") {
      if (context.authorized) await closeOpenPrediction(context);
      return;
    }

    // Consultas para cualquiera, tenga o no cuenta en la tienda. Se contestan también sin directo.
    if (command.type === "auction") {
      return void (await reply(context, auctionText(await currentAuction(), context.platform), QUERY));
    }
    if (command.type === "top") {
      const board = await getMonthlyLeaderboard(adMonth());
      return void (await reply(context, topText(board.entries.slice(0, 3)), QUERY));
    }
    if (command.type === "help") return void (await reply(context, commandsText(context.platform), QUERY));
    // !bonos, !discord, !tienda…: el mismo texto para todos, también sin directo.
    if (command.type === "text") {
      const text = await textCommandReply(command.key, context.platform, { who: chatName(context.chatterName) });
      if (text) await reply(context, text, { ...QUERY, enlacesPropios: true });
      return;
    }
    if (command.type === "prediction") {
      const [bonus, classic] = await Promise.all([getStreamOverlayPrediction(), getClassicOverlayPrediction()]);
      return void (await reply(context, predictionInfoText(bonus, classic, Math.floor(Date.now() / 1000)), QUERY));
    }

    // El resto son para usuarios de la tienda: sin vincular, se avisa (sin
    // enlace en Twitch); baneados, silencio.
    if (!context.user) {
      const where = context.platform === "twitch" ? "en la web" : "en https://mateoz.com";
      // Se le dice también sin directo: !bet y !paga valen sin directo.
      await reply(context, `${who} vincula tu cuenta ${where}`, QUERY);
      return;
    }
    if (context.user.is_banned) return;
    const userId = context.user.id;

    if (command.type === "points") {
      const { points, vip } = await balances(userId);
      await reply(context, `${who} tienes ${fmtInt(points)} puntos` + (vip !== null ? ` · ${fmtInt(vip)} VIP` : ""), QUERY);
      return;
    }

    // !bet y !paga valen también sin directo (mientras la predicción siga abierta)
    // y se contestan siempre.
    const answer = QUERY;

    if (!memoryRateLimit(`prediction:${userId}`, RATE_RULES.prediction)) return;
    // Como en la extensión: para apostar o votar hay que haber confirmado que es mayor de 18.
    if (context.user.adult === false) {
      const where = context.platform === "twitch" ? "en la web" : "en https://mateoz.com";
      await reply(context, `${who} confirma ${where} que eres mayor de edad`, answer);
      return;
    }
    const text =
      command.type === "bet" ? await betReply(context, userId, command) : await voteReply(context, userId, command.number);
    if (text) await reply(context, text, answer);
  } catch (error) {
    console.error(`[CHAT] ${context.platform} !${command.type} falló:`, error);
  }
}
