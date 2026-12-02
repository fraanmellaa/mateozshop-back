import { createHash } from "crypto";

import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { registerChatPresence } from "@/app/utils/economy/presence";
import { updatePlatformUsername } from "@/app/utils/users";

import { type ChatCommand, isChatCommand, parseChatCommand } from "./commands";
import type { ChatCommandContext } from "./run";
import { getAntiFarmSettings, type AntiFarmSettings } from "./settings";
import { countMessageForTimers } from "./timers";

export type Platform = "kick" | "twitch";

export type ChatMessage = {
  platform: Platform;
  messageId: string;
  chatterId: string;
  chatterName: string;
  text: string;
  isStreamer: boolean; // el emisor es el dueño del canal
  isModerator: boolean; // moderador (insignia del evento)
};

type LinkedUser = {
  id: number;
  is_banned: boolean;
  username: string | null;
  /** Ha confirmado en la web que es mayor de 18. */
  adult: boolean;
};

const USER_CACHE_TTL_MS = 30_000;
const USER_CACHE_MAX = 5000;
// Los no vinculados también se cachean: la mayoría del chat no lo está.
const userCache = new Map<string, { user: LinkedUser | null; expiresAt: number }>();

async function findLinkedUser(platform: Platform, chatterId: string): Promise<LinkedUser | null> {
  const key = `${platform}:${chatterId}`;
  const hit = userCache.get(key);
  if (hit && Date.now() < hit.expiresAt) return hit.user;

  const idColumn = platform === "kick" ? "kick_id" : "twitch_id";
  const nameColumn = platform === "kick" ? "kick_username" : "twitch_username";
  const { data, error } = await getSupabaseAdmin()
    .from("users")
    .select(`id, is_banned, adult_confirmed_at, ${nameColumn}`)
    .eq(idColumn, chatterId)
    .limit(1);
  if (error) throw error;

  const row = data?.[0] as Record<string, unknown> | undefined;
  const user: LinkedUser | null = row
    ? {
        id: Number(row.id),
        is_banned: Boolean(row.is_banned),
        adult: Boolean(row.adult_confirmed_at),
        username: typeof row[nameColumn] === "string" ? (row[nameColumn] as string) : null,
      }
    : null;

  if (userCache.size >= USER_CACHE_MAX) userCache.clear();
  userCache.set(key, { user, expiresAt: Date.now() + USER_CACHE_TTL_MS });
  return user;
}

/** Contenido mínimo para contar como actividad: longitud y variedad de caracteres. */
export function isMeaningfulText(text: string, rules: AntiFarmSettings): boolean {
  const trimmed = text.trim();
  if (trimmed.length < rules.minLength) return false;
  const distinct = new Set(trimmed.toLowerCase().match(/[\p{L}\p{N}]/gu) ?? []);
  return distinct.size >= rules.minDistinctChars;
}

function textHash(text: string) {
  const normalized = text.trim().toLowerCase().replace(/\s+/g, " ");
  return createHash("sha256").update(normalized).digest("hex").slice(0, 32);
}

export type ChatOutcome = {
  /** El chatter está vinculado a un usuario. */
  linked: boolean;
  /** El mensaje contó como actividad. */
  counted: boolean;
  /** Comando del mensaje, si lo es y está bien escrito (lo ejecuta `runChatCommand`). */
  command: ChatCommand | null;
  /** Datos de quien lo manda, para ejecutar el comando. */
  context: ChatCommandContext;
};

/**
 * Procesa un mensaje de chat ya verificado y deduplicado: mapea al usuario
 * vinculado (los no vinculados y los baneados se ignoran), actualiza el nombre
 * guardado si cambió, apunta que está en el directo (un mensaje activa los
 * puntos por minuto: ver `economy/presence`) y registra la actividad aplicando
 * el anti-farmeo.
 * Los comandos (`!lluvia`, `!bet`, `!paga`, `!puntos`) se devuelven sin
 * ejecutar: lo hace quien llama, en segundo plano, con `runChatCommand`. Quien
 * los manda no tiene por qué estar vinculado (un moderador puede lanzar una
 * lluvia sin cuenta en la tienda).
 */
export async function processChatMessage(message: ChatMessage): Promise<ChatOutcome> {
  const command = parseChatCommand(message.text);
  // Cualquier mensaje de gente (vinculada o no, comando o no) cuenta para los timers.
  await countMessageForTimers(message.platform, message.chatterName);

  const user = await findLinkedUser(message.platform, message.chatterId);
  const context: ChatCommandContext = {
    platform: message.platform,
    messageId: message.messageId,
    chatterId: message.chatterId,
    chatterName: message.chatterName,
    authorized: message.isStreamer || message.isModerator,
    streamer: message.isStreamer,
    user: user ? { id: user.id, is_banned: user.is_banned, adult: user.adult } : null,
  };
  if (!user || user.is_banned) return { linked: Boolean(user), counted: false, command, context };

  if (message.chatterName && user.username !== message.chatterName) {
    try {
      await updatePlatformUsername(user.id, message.platform, message.chatterName);
      user.username = message.chatterName;
    } catch (error) {
      console.error("Error updating platform username:", error);
    }
  }

  // Los comandos no cuentan como actividad.
  if (command || isChatCommand(message.text)) return { linked: true, counted: false, command, context };

  // Con directo, el primer mensaje activa los puntos de ese directo; los
  // siguientes renuevan la hora que vale un mensaje sin la extensión.
  await registerChatPresence(user.id, message.platform);

  const rules = await getAntiFarmSettings();
  const { data, error } = await getSupabaseAdmin().rpc("chat_register_message", {
    p_user_id: user.id,
    p_platform: message.platform,
    p_text_hash: textHash(message.text),
    p_valid: isMeaningfulText(message.text, rules),
    p_now: Math.floor(Date.now() / 1000),
    p_min_gap: rules.minGapSeconds,
    p_repeat_window: rules.repeatWindowSeconds,
  });
  if (error) throw error;

  return { linked: true, counted: data === true, command, context };
}
