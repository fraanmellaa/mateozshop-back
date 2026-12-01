import { NextRequest, NextResponse, after } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { streamClosedText, streamResolvedText } from "@/app/utils/chat/announce";
import { announceInChat } from "@/app/utils/chat/bot";
import {
  cancelStreamPrediction,
  closeStreamPrediction,
  getStreamOverlayPrediction,
  resolveStreamPrediction,
  STREAM_PREDICTION_MESSAGES,
  StreamPredictionError,
} from "@/app/utils/streamPredictions";
import { adminActionSchema } from "@/app/utils/streamPredictions/schema";

type Params = { params: Promise<{ id: string }> };

// Acciones sobre una predicción del directo: cerrar la votación, poner el
// resultado (elige al ganador y le paga) o anularla. El cierre y el resultado
// de las de número («¿cuánto paga?») se avisan en el chat, en segundo plano.

/** La predicción tal como la enseña el overlay, solo si es esta (las de opciones no van por el chat). */
async function overlayOf(id: number) {
  const prediction = await getStreamOverlayPrediction().catch(() => null);
  return prediction && prediction.id === id ? prediction : null;
}
export async function POST(request: NextRequest, { params }: Params) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const rawId = (await params).id;
  if (!/^\d{1,15}$/.test(rawId)) {
    return NextResponse.json({ success: false, error: "ID no válido" }, { status: 400 });
  }
  const id = Number(rawId);

  const parsed = adminActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || "Datos no válidos" },
      { status: 400 }
    );
  }

  try {
    const action = parsed.data;
    if (action.action === "close") {
      await closeStreamPrediction(id);
      after(async () => {
        const prediction = await overlayOf(id);
        if (prediction?.status === "closed") await announceInChat(streamClosedText(prediction.votes));
      });
      return NextResponse.json({ success: true });
    }
    if (action.action === "cancel") {
      await cancelStreamPrediction(id);
      return NextResponse.json({ success: true });
    }
    const result = await resolveStreamPrediction(id, { option: action.option, number: action.number });
    after(async () => {
      const prediction = await overlayOf(id);
      if (prediction?.status === "resolved" && prediction.result !== null) {
        await announceInChat(
          streamResolvedText({ unit: prediction.unit, result: prediction.result, winner: prediction.winner })
        );
      }
    });
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof StreamPredictionError) {
      return NextResponse.json(
        { success: false, code: error.code, error: STREAM_PREDICTION_MESSAGES[error.code] ?? error.code },
        { status: error.status }
      );
    }
    console.error("Error updating stream prediction:", error);
    return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500 });
  }
}
