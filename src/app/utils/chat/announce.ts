import { isMissingFunction } from "@/app/utils/products/currency";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

import { type ChatPlatform, announceInChat } from "./bot";
import { type Notice, rainText } from "./eventTexts";

export { fmtInt, fmtNum } from "./format";

/**
 * Avisos del bot para todo el chat: lo que pasa con las predicciones y las
 * lluvias. Los textos están en `eventTexts` (funciones puras); aquí se decide
 * cuándo salen. Nada de esto lanza: avisar en el chat es accesorio.
 */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// ───────────── un estado, un aviso ─────────────

// Sin la migración 0053 se recuerda en memoria (vale mientras viva el servidor).
const claimed = new Set<string>();

/**
 * true la primera vez que se pide esa clave (`tipo:id:estado`) y false las
 * siguientes: un mismo estado de una predicción se avisa una sola vez, lo
 * dispare quien lo dispare.
 */
export async function claimNotice(key: string): Promise<boolean> {
  try {
    const { data, error } = await getSupabaseAdmin().rpc("chat_bot_aviso_claim", { p_clave: key });
    if (!error) return data === true;
    if (!isMissingFunction(error, "chat_bot_aviso_claim")) {
      console.error("[CHAT] no se pudo apuntar el aviso:", error.message);
    }
  } catch (error) {
    console.error("[CHAT] no se pudo apuntar el aviso:", error);
  }
  if (claimed.has(key)) return false;
  if (claimed.size > 5000) claimed.clear();
  claimed.add(key);
  return true;
}

/** Dice en el chat el aviso de una predicción (el texto puede cambiar según la plataforma). */
export async function announceNotice(noticeFor: (platform: ChatPlatform) => Notice): Promise<void> {
  try {
    await announceInChat((platform) => noticeFor(platform).texto);
  } catch (error) {
    console.error("[CHAT] no se pudo avisar en el chat:", error);
  }
}

// ───────────── lluvias ─────────────

const RAIN_GAP_SECONDS = 30;

async function rainClaim(points: number): Promise<{ send: number; wait: number } | null> {
  const { data, error } = await getSupabaseAdmin().rpc("chat_bot_rain", { p_points: points, p_gap: RAIN_GAP_SECONDS });
  if (error) {
    if (!isMissingFunction(error, "chat_bot_rain")) console.error("[CHAT] no se pudo apuntar la lluvia:", error.message);
    return null;
  }
  const row = data as { send?: unknown; wait?: unknown } | null;
  return { send: Number(row?.send) || 0, wait: Number(row?.wait) || 0 };
}

/**
 * Avisa de una lluvia, se lance con `!lluvia`, desde el Stream Deck o desde el
 * panel. Como mucho un aviso cada 30 segundos: si llegan varias seguidas, las
 * que caen dentro de ese rato se suman y salen en un solo mensaje cuando se
 * cumple. Pensada para ejecutarse en segundo plano (`after`): puede esperar.
 */
export async function announceStreamPoints(result: { points: number }): Promise<void> {
  try {
    let turn = await rainClaim(result.points);
    // Sin la migración 0053 no hay con qué agrupar: se avisa de cada una.
    if (!turn) return void (await announceInChat(rainText(result.points)));
    if (turn.send === 0 && turn.wait > 0) {
      await sleep(Math.min(turn.wait, RAIN_GAP_SECONDS) * 1000 + 300);
      turn = await rainClaim(0);
    }
    if (turn && turn.send > 0) await announceInChat(rainText(turn.send));
  } catch (error) {
    console.error("[CHAT] no se pudo avisar de la lluvia:", error);
  }
}
