import { KICK_API } from "@/app/utils/live/connections";
import { getLivePlatforms } from "@/app/utils/live/status";
import { HELIX } from "@/app/utils/twitch/helix";
import { requireEnv } from "@/lib/env";

import { type BotPlatform, getBotCredentials } from "./botAccount";

/**
 * Escribir en el chat de Kick y de Twitch con la cuenta del bot (mateozshop).
 *
 *  · Los avisos (predicciones, lluvias) y las respuestas a lo que mueve puntos
 *    solo salen en la plataforma que está en directo. Las consultas (!comandos,
 *    !puntos, !top, !puja, !prediccion) se contestan también sin directo: quien
 *    llama lo pide con `sinDirecto`.
 *  · Como mucho 450 caracteres; lo que sobra se corta con «…».
 *  · Al menos 1,5 segundos entre mensaje y mensaje en una misma plataforma.
 *  · En Twitch nunca salen enlaces ni la dirección de la web, salvo las webs
 *    propias en los comandos de texto y los timers (`enlacesPropios`).
 *  · Nunca lanza: un fallo del chat no puede romper una predicción.
 */
export type ChatSendResult = "sent" | "offline" | "not_connected" | "failed";

export const CHAT_MESSAGE_LIMIT = 450;
const GAP_MS = 1500;

/** Texto de una sola línea, sin espacios de más y cortado con «…» si no cabe. */
export function fitChatText(text: string, limit = CHAT_MESSAGE_LIMIT): string {
  const clean = text.replace(/\s+/g, " ").trim();
  // Se corta por caracteres completos (un emoji no se parte por la mitad).
  const chars = Array.from(clean);
  return chars.length > limit ? `${chars.slice(0, limit - 1).join("").trimEnd()}…` : clean;
}

/**
 * Twitch no admite enlaces ni promoción de la web: se quitan por si algún texto
 * los trae (los textos del bot ya se escriben sin ellos para Twitch).
 */
export function twitchSafeText(text: string, options: { enlacesPropios?: boolean } = {}): string {
  // Las webs propias se apartan antes de filtrar y se devuelven después.
  const kept: string[] = [];
  const guarded = options.enlacesPropios
    ? text.replace(/\S+/g, (word) => {
        // «mateoz.com/bonos,»: la coma o el punto de detrás no son parte de la web.
        const [, link, tail] = /^(.*?)([,.;:!?)»]*)$/.exec(word) ?? [word, word, ""];
        return OWN_LINK.test(link) ? `\u0000${kept.push(link) - 1}\u0000${tail}` : word;
      })
    : text;
  return guarded
    .replace(/\s*·?\s*(?:vincula tu cuenta en\s+|puja en\s+)?(?:https?:\/\/\S+|(?:www\.)?mateoz\.com\S*)/gi, "")
    .replace(/https?:\/\/\S+/gi, "")
    // Webs sin «https://» (stake.com, discord.gg/x…) tampoco.
    .replace(/[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.(?:com|net|org|io|gg|es|bet|casino|tv|xyz|me|co|app|link|ly|win|vip|club|site|online|top|eu|uk|info|pro|live|fun)(?![\p{L}\p{N}])\S*/giu, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\u0000(\d+)\u0000/g, (_, index: string) => kept[Number(index)] ?? "");
}

/**
 * Webs que pueden salir en Twitch en los comandos de texto: mateoz.com (con su
 * ruta y su ancla), la invitación del Discord, juegoseguro.es y las redes
 * (Instagram, YouTube, Twitter/X, TikTok, Kick, Twitch, Prime y Spotify). Nunca la de
 * un casino: los casinos van siempre por mateoz.com/bonos.
 */
const OWN_LINK =
  /^(?:(?:https?:\/\/)?(?:(?:www|m|vm)\.)?(?:mateoz\.com|instagram\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|tiktok\.com|kick\.com|twitch\.tv|twitch\.amazon\.com|open\.spotify\.com)(?:\/[\w\-/#.@?=&%]*)?|(?:https?:\/\/)?(?:discord\.gg\/mateoz|juegoseguro\.es))$/i;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Cola en memoria: los mensajes de una plataforma salen de uno en uno y separados.
const queues: Record<BotPlatform, Promise<unknown>> = { kick: Promise.resolve(), twitch: Promise.resolve() };
const lastSentAt: Record<BotPlatform, number> = { kick: 0, twitch: 0 };

async function post(platform: BotPlatform, content: string): Promise<ChatSendResult> {
  const bot = await getBotCredentials(platform);
  if (!bot) return "not_connected";

  let response: Response;
  if (platform === "kick") {
    const channel = requireEnv("KICK_BROADCASTER_USER_ID");
    // Con «bot» Kick manda el mensaje al canal de la cuenta que dio el permiso.
    // La cuenta del bot es otra, así que escribe como usuario en el canal de MateoZ.
    const body =
      bot.userId === channel
        ? { content, type: "bot" }
        : { content, type: "user", broadcaster_user_id: Number(channel) };
    response = await fetch(`${KICK_API}/chat`, {
      method: "POST",
      headers: { Authorization: `Bearer ${bot.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } else {
    response = await fetch(`${HELIX}/chat/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bot.accessToken}`,
        "Client-Id": requireEnv("TWITCH_CLIENT_ID"),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        broadcaster_id: requireEnv("TWITCH_BROADCASTER_ID"),
        sender_id: bot.userId,
        message: content,
      }),
      signal: AbortSignal.timeout(8000),
    });
  }

  if (!response.ok) {
    console.error(`[CHAT] ${platform}: el mensaje no se envió (${response.status})`);
    return "failed";
  }
  if (platform === "twitch") {
    // Twitch responde 200 aunque descarte el mensaje (p. ej. por repetido).
    const sent = (await response.json().catch(() => null))?.data?.[0];
    if (sent && sent.is_sent === false) {
      console.warn(`[CHAT] twitch descartó el mensaje: ${sent.drop_reason?.code ?? "sin motivo"}`);
      return "failed";
    }
  }
  return "sent";
}

export type ChatSendOptions = {
  /** Mandarlo aunque esa plataforma no esté en directo (solo para respuestas a consultas). */
  sinDirecto?: boolean;
  /** En Twitch, dejar las webs propias (comandos de texto y timers). */
  enlacesPropios?: boolean;
};

/** Manda un mensaje al chat de esa plataforma. Devuelve qué ha pasado; nunca lanza. */
export function enviarChat(plataforma: BotPlatform, texto: string, opciones: ChatSendOptions = {}): Promise<ChatSendResult> {
  const content = fitChatText(
    plataforma === "twitch" ? twitchSafeText(texto, { enlacesPropios: opciones.enlacesPropios }) : texto
  );
  if (!content) return Promise.resolve("failed");

  const run = async (): Promise<ChatSendResult> => {
    try {
      if (!opciones.sinDirecto) {
        const live = await getLivePlatforms();
        if (!live[plataforma]) return "offline";
      }

      const wait = lastSentAt[plataforma] + GAP_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const result = await post(plataforma, content);
      // Solo cuenta para la espera lo que de verdad ha ido a la plataforma.
      if (result !== "not_connected") lastSentAt[plataforma] = Date.now();
      return result;
    } catch (error) {
      console.error(`[CHAT] ${plataforma}: error al enviar al chat:`, error instanceof Error ? error.message : error);
      return "failed";
    }
  };
  const next = queues[plataforma].then(run, run);
  queues[plataforma] = next;
  return next;
}

/** Solo para los tests: olvida cuándo salió el último mensaje. */
export function resetChatQueue(): void {
  lastSentAt.kick = 0;
  lastSentAt.twitch = 0;
}
