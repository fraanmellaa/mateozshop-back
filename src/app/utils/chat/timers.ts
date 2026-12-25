import { getLivePlatforms } from "@/app/utils/live/status";
import { isMissingFunction } from "@/app/utils/products/currency";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { CHAT_PLATFORMS, type ChatPlatform } from "./bot";
import { type ChatSendResult, enviarChat } from "./send";
import { type TextCommandKey, textCommandAllowed, textCommandReply } from "./textCommands";

/**
 * Timers del bot: cada 5 minutos dice en el chat uno de los comandos de texto
 * (en los casinos, con el nombre delante: ahí nadie ha escrito el comando),
 * en este orden y vuelta a empezar. Solo con directo en esa plataforma y si
 * desde el último ha habido al menos 3 mensajes de gente en ese chat (para no
 * hablar solo). Kick y Twitch llevan cada uno su turno; en Twitch se saltan
 * los que no se pueden decir ahí (ver `CASINOS_EN_TWITCH`).
 *
 * Lo lanza el cron cada minuto (`/api/cron/chat/timers`). El estado se guarda
 * en `app_settings`, dos claves por plataforma: `chat_timers:<plataforma>`
 * (cuándo salió el último y cuál toca) y `chat_timers:<plataforma>:mensajes`
 * (mensajes desde entonces; solo se cuentan hasta 3). Nada de esto lanza.
 */
export const TIMER_ORDER: readonly TextCommandKey[] = [
  "barcelona",
  "tienda",
  "granmadrid",
  "discord",
  "betfair",
  "extension",
  "jr",
  "vip",
];

export const TIMER_GAP_SECONDS = 5 * 60;
export const TIMER_MIN_MESSAGES = 3;
/** El cron no llega siempre en el segundo exacto: margen para no saltarse un turno. */
const CRON_SLACK_SECONDS = 20;

/** Bots del chat: sus mensajes no cuentan (empezando por el nuestro). */
const BOT_NAMES = new Set([
  "mateozshop",
  "mateozcom",
  "streamelements",
  "nightbot",
  "botrix",
  "kickbot",
  "moobot",
  "fossabot",
  "sery_bot",
  "wizebot",
]);

type TimerState = { sentAt: number; index: number };

const stateKey = (platform: ChatPlatform) => `chat_timers:${platform}`;
const countKey = (platform: ChatPlatform) => `chat_timers:${platform}:mensajes`;
const now = () => Math.floor(Date.now() / 1000);

async function readValue(key: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await getSupabaseAdmin().from("app_settings").select("value").eq("key", key).limit(1);
  if (error) throw error;
  const value = data?.[0]?.value;
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

async function writeValue(key: string, value: Record<string, unknown>): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("app_settings")
    .upsert({ key, value, updated_at: now() }, { onConflict: "key" });
  if (error) throw error;
}

// Cuando ya hay 3 mensajes no hace falta seguir contando: durante un rato no
// se vuelve a mirar (ahorra una lectura por mensaje cuando el chat va rápido).
const ENOUGH_TTL_MS = 20_000;
const enoughUntil: Record<ChatPlatform, number> = { kick: 0, twitch: 0 };

/** Apunta un mensaje del chat para los timers. Los de los bots no cuentan. Nunca lanza. */
export async function countMessageForTimers(platform: ChatPlatform, chatterName: string): Promise<void> {
  if (BOT_NAMES.has(chatterName.trim().toLowerCase())) return;
  if (Date.now() < enoughUntil[platform]) return;
  try {
    const n = Number((await readValue(countKey(platform)))?.n) || 0;
    if (n >= TIMER_MIN_MESSAGES) {
      enoughUntil[platform] = Date.now() + ENOUGH_TTL_MS;
      return;
    }
    await writeValue(countKey(platform), { n: n + 1 });
  } catch (error) {
    console.error("[CHAT] no se pudo contar el mensaje para los timers:", error);
  }
}

/** El timer que toca a partir de `index` en esa plataforma, y el turno siguiente. */
export function nextTimer(index: number, platform: ChatPlatform): { key: TextCommandKey; next: number } | null {
  const size = TIMER_ORDER.length;
  const start = ((index % size) + size) % size;
  for (let step = 0; step < size; step++) {
    const at = (start + step) % size;
    if (textCommandAllowed(TIMER_ORDER[at], platform)) return { key: TIMER_ORDER[at], next: (at + 1) % size };
  }
  return null;
}

export type TimerOutcome = "offline" | "too_soon" | "quiet_chat" | ChatSendResult | "failed";

/** ¿Toca timer? (puro, para probarlo). */
export function timerDue(state: TimerState, messages: number, at: number): "too_soon" | "quiet_chat" | null {
  if (at - state.sentAt < TIMER_GAP_SECONDS - CRON_SLACK_SECONDS) return "too_soon";
  if (messages < TIMER_MIN_MESSAGES) return "quiet_chat";
  return null;
}

/**
 * Apunta el turno (cuándo salió y cuál toca después) y pone a 0 los mensajes.
 * Con la migración 0072 lo hace de forma atómica y solo si sigue tocando: si el
 * cron se solapa consigo mismo, una de las dos ejecuciones se lleva false y no
 * manda nada. Sin la 0072, escribe como antes (siempre true).
 */
async function claimTurn(platform: ChatPlatform, nextIndex: number, at: number): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin().rpc("chat_timer_claim", {
    p_platform: platform,
    p_next_index: nextIndex,
    p_min_gap: TIMER_GAP_SECONDS - CRON_SLACK_SECONDS,
    p_now: at,
  });
  if (!error) return data === true;
  if (!isMissingFunction(error, "chat_timer_claim")) throw error;

  await writeValue(stateKey(platform), { sentAt: at, index: nextIndex });
  await writeValue(countKey(platform), { n: 0 });
  return true;
}

async function runTimer(platform: ChatPlatform): Promise<TimerOutcome> {
  try {
    const stored = await readValue(stateKey(platform));
    const state: TimerState = { sentAt: Number(stored?.sentAt) || 0, index: Number(stored?.index) || 0 };
    const messages = Number((await readValue(countKey(platform)))?.n) || 0;
    const at = now();
    const wait = timerDue(state, messages, at);
    if (wait) return wait;

    const timer = nextTimer(state.index, platform);
    if (!timer) return "failed";
    const text = await textCommandReply(timer.key, platform, { withName: true });
    if (!text) return "failed";
    // Se apunta antes de mandarlo: si algo falla a medias, mejor saltarse uno que repetirlo.
    if (!(await claimTurn(platform, timer.next, at))) return "too_soon";
    enoughUntil[platform] = 0;
    return await enviarChat(platform, text, { enlacesPropios: true });
  } catch (error) {
    console.error(`[CHAT] ${platform}: el timer falló:`, error);
    return "failed";
  }
}

/** Lo que hace el cron cada minuto: un timer en cada chat que esté en directo, si le toca. */
export async function runChatTimers(): Promise<Record<ChatPlatform, TimerOutcome>> {
  const live = await getLivePlatforms();
  const entries = await Promise.all(
    CHAT_PLATFORMS.map(async (platform) => [platform, live[platform] ? await runTimer(platform) : "offline"] as const)
  );
  return Object.fromEntries(entries) as Record<ChatPlatform, TimerOutcome>;
}
