import {
  classicCancelledText,
  classicLockedText,
  classicResolvedText,
  streamClosedText,
  streamResolvedText,
} from "@/app/utils/chat/announce";
import { announceInChat } from "@/app/utils/chat/bot";
import { emitBetEvent, getClassicPrediction } from "@/app/utils/classicPredictions";
import { emitBonusEvent, getStreamOverlayPrediction } from "@/app/utils/streamPredictions";

/**
 * Avisos de lo que pasa con una predicción: el evento para el bot de Discord y
 * el mensaje en el chat de Kick y Twitch. Los llaman, en segundo plano
 * (`after`), el panel de admin y el panel del directo, para que avisen igual
 * los dos. Nunca lanzan.
 */

/** La predicción de número por su id; sin la 0051 (no se puede pedir por id), la del overlay si es esa. */
async function bonusById(id: number) {
  const byId = await getStreamOverlayPrediction(60, id).catch(() => null);
  if (byId) return byId;
  const current = await getStreamOverlayPrediction(60).catch(() => null);
  return current && current.id === id ? current : null;
}

/** «¿Cuánto paga?»: se ha abierto, cerrado, resuelto o anulado. */
export async function noticeBonusChange(id: number, change: "open" | "close" | "resolve" | "cancel"): Promise<void> {
  try {
    await emitBonusEvent(id);
    if (change === "open" || change === "cancel") return;
    const prediction = await bonusById(id);
    if (!prediction) return;
    if (change === "close" && prediction.status === "closed") {
      await announceInChat(streamClosedText(prediction.votes));
    }
    if (change === "resolve" && prediction.status === "resolved" && prediction.result !== null) {
      await announceInChat(
        streamResolvedText({ unit: prediction.unit, result: prediction.result, winner: prediction.winner })
      );
    }
  } catch (error) {
    console.error(`[NOTICES] aviso de la predicción ${id} (${change}) falló:`, error);
  }
}

type ClassicResolved = Parameters<typeof classicResolvedText>[0];

/** Classic: se ha abierto, cerrado (`lock`), resuelto (`resolved` = lo que devolvió el pago) o anulado. */
export async function noticeClassicChange(
  id: number,
  change: "open" | "lock" | "cancel" | { resolved: ClassicResolved }
): Promise<void> {
  try {
    await emitBetEvent(id);
    if (change === "open") return;
    if (change === "cancel") return void (await announceInChat(classicCancelledText()));
    if (change === "lock") {
      const prediction = await getClassicPrediction(id).catch(() => null);
      if (prediction) await announceInChat(classicLockedText(prediction.options.reduce((sum, o) => sum + o.pool, 0)));
      return;
    }
    await announceInChat(classicResolvedText(change.resolved));
  } catch (error) {
    console.error(`[NOTICES] aviso de la predicción ${id} falló:`, error);
  }
}
