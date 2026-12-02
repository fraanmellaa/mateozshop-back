import { isMissingFunction, isMissingTable } from "@/app/utils/products/currency";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { getLivePlatforms } from "@/app/utils/live/status";

import { isBotConnected } from "./botAccount";
import { type ChatSendResult, enviarChat } from "./send";

/**
 * El bot del chat. El back contesta en Kick y en Twitch con la cuenta del bot
 * (Ajustes → «Bot del chat»). Para no llenar el chat, las respuestas no se
 * mandan una a una: se apuntan en `chat_outbox` (migración 0050) y salen
 * juntas, como mucho un mensaje cada 5 segundos por plataforma:
 *     «@ana 500 a la A · @pepe 1.000 a la C»
 *
 * Los avisos para todo el chat (predicciones, lluvias) van aparte, cada uno en
 * su mensaje (`announceInChat`), y solo con directo.
 *
 * Sin directo el bot solo contesta a las consultas (!comandos, !puntos, !top,
 * !puja, !prediccion): esas respuestas se apuntan con `sinDirecto`. Las demás
 * (lo que mueve puntos) no se apuntan si la plataforma no está en directo.
 *
 * Todo aquí es accesorio y nunca lanza: si falta la migración o la cuenta del
 * bot no está conectada, los comandos funcionan igual y el bot no dice nada.
 */

export type ChatPlatform = "kick" | "twitch";
export const CHAT_PLATFORMS: readonly ChatPlatform[] = ["kick", "twitch"];

/** Segundos entre mensaje y mensaje del bot en una misma plataforma. */
const GAP_SECONDS = 5;
/** Largo de cada mensaje (Kick y Twitch admiten 500). */
const MESSAGE_LIMIT = 450;
/** Largo de una respuesta suelta: lo que admite la columna. */
const REPLY_LIMIT = 300;
const SEPARATOR = " · ";

// ¿Se puede escribir en cada plataforma? Se recuerda un minuto para no
// consultarlo con cada mensaje del chat.
const CAN_SEND_TTL_MS = 60_000;
const canSendCache = new Map<ChatPlatform, { value: boolean; expiresAt: number }>();
// Sin la migración 0050 no hay cola: se vuelve a mirar pasado un minuto.
let outboxMissingUntil = 0;

async function canSend(platform: ChatPlatform): Promise<boolean> {
  const hit = canSendCache.get(platform);
  if (hit && Date.now() < hit.expiresAt) return hit.value;
  const value = await isBotConnected(platform);
  canSendCache.set(platform, { value, expiresAt: Date.now() + CAN_SEND_TTL_MS });
  return value;
}

/** Texto de una sola línea, sin espacios de más y recortado. */
export function cleanChatText(text: string, limit = REPLY_LIMIT): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1).trimEnd()}…` : clean;
}

/**
 * Junta las respuestas en los menos mensajes posibles, separadas por « · »,
 * sin partir ninguna y sin pasar del largo de un mensaje.
 */
export function groupChatTexts(texts: string[], limit = MESSAGE_LIMIT): string[] {
  const messages: string[] = [];
  let current = "";
  for (const raw of texts) {
    const text = cleanChatText(raw, limit);
    if (!text) continue;
    if (!current) current = text;
    else if (current.length + SEPARATOR.length + text.length <= limit) current += SEPARATOR + text;
    else {
      messages.push(current);
      current = text;
    }
  }
  if (current) messages.push(current);
  return messages;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function claim(platform: ChatPlatform): Promise<{ texts: string[]; wait: number } | null> {
  const { data, error } = await getSupabaseAdmin().rpc("chat_outbox_claim", {
    p_platform: platform,
    p_min_gap: GAP_SECONDS,
  });
  if (error) {
    if (isMissingFunction(error, "chat_outbox_claim")) outboxMissingUntil = Date.now() + 60_000;
    else console.error("[CHAT] no se pudo leer la cola de respuestas:", error.message);
    return null;
  }
  const row = data as { texts?: unknown; wait?: unknown } | null;
  return {
    texts: Array.isArray(row?.texts) ? row.texts.map(String) : [],
    wait: Number(row?.wait) || 0,
  };
}

/**
 * Manda lo que haya pendiente en esa plataforma. Si el último mensaje salió
 * hace menos de 5 segundos, espera lo que falte y lo intenta una vez más (así
 * las respuestas que llegan mientras tanto salen juntas). Pensada para
 * ejecutarse en segundo plano (`after`).
 */
export async function flushChat(platform: ChatPlatform): Promise<ChatSendResult | "nothing"> {
  if (Date.now() < outboxMissingUntil) return "nothing";
  try {
    let claimed = await claim(platform);
    // Hasta dos esperas: si otro servidor acaba de mandar un mensaje, lo que
    // quede pendiente sale en el siguiente hueco.
    for (let tries = 0; tries < 2 && claimed && claimed.texts.length === 0 && claimed.wait > 0; tries++) {
      await sleep(Math.min(claimed.wait, GAP_SECONDS) * 1000 + 250);
      claimed = await claim(platform);
    }
    if (!claimed || claimed.texts.length === 0) return "nothing";

    let result: ChatSendResult = "sent";
    // Como mucho tres mensajes seguidos: lo que no quepa se pierde antes que inundar el chat.
    for (const message of groupChatTexts(claimed.texts).slice(0, 3)) {
      // Lo que hay en la cola ya pasó el filtro del directo al apuntarse.
      const sent = await enviarChat(platform, message, { sinDirecto: true });
      if (sent !== "sent") result = sent;
    }
    return result;
  } catch (error) {
    console.error("[CHAT] fallo al enviar las respuestas:", error);
    return "failed";
  }
}

export type ReplyOptions = {
  /** La respuesta vale también sin directo (consultas). Sin esto, sin directo no se contesta. */
  sinDirecto?: boolean;
  /**
   * Lleva webs propias que deben salir también en Twitch (comandos de texto).
   * Va en su propio mensaje, sin pasar por la cola: al juntarla con otras
   * respuestas se filtraría el mensaje entero.
   */
  enlacesPropios?: boolean;
};

/**
 * Apunta una respuesta para esa plataforma. false si el bot no puede escribir
 * ahí, o si no hay directo en ella y la respuesta no es de las que valen sin directo.
 */
export async function queueChatText(platform: ChatPlatform, text: string, options: ReplyOptions = {}): Promise<boolean> {
  const clean = cleanChatText(text);
  if (!clean || Date.now() < outboxMissingUntil) return false;
  try {
    if (!(await canSend(platform))) return false;
    if (!options.sinDirecto && !(await getLivePlatforms())[platform]) return false;
    const { error } = await getSupabaseAdmin()
      .from("chat_outbox")
      .insert({ platform, text: clean, created_at: Math.floor(Date.now() / 1000) });
    if (error) {
      if (isMissingTable(error, "chat_outbox")) outboxMissingUntil = Date.now() + 60_000;
      else console.error("[CHAT] no se pudo apuntar la respuesta:", error.message);
      return false;
    }
    return true;
  } catch (error) {
    console.error("[CHAT] no se pudo apuntar la respuesta:", error);
    return false;
  }
}

/** Contesta en la plataforma desde la que llegó el comando (agrupado con las demás respuestas). */
export async function replyInChat(platform: ChatPlatform, text: string, options: ReplyOptions = {}): Promise<void> {
  if (options.enlacesPropios) {
    if (await canSend(platform)) await enviarChat(platform, text, options);
    return;
  }
  if (await queueChatText(platform, text, options)) await flushChat(platform);
}

/**
 * Aviso para todo el chat (una predicción que se abre, se cierra o se resuelve;
 * una lluvia): un mensaje propio en cada plataforma que esté en directo. Con
 * una función el texto cambia según la plataforma (en Twitch no se ponen
 * enlaces). Nunca lanza.
 */
export async function announceInChat(text: string | ((platform: ChatPlatform) => string)): Promise<void> {
  await Promise.all(
    CHAT_PLATFORMS.map((platform) => enviarChat(platform, typeof text === "function" ? text(platform) : text))
  );
}
