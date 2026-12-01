import { after } from "next/server";

import { createClassicPrediction, listClassicPredictionsForAdmin } from "@/app/utils/classicPredictions";
import { CLASSIC_DEFAULT_MAX_BET, CLASSIC_DEFAULT_MIN_BET } from "@/app/utils/classicPredictions/schema";
import { directoAction } from "@/app/utils/panel/directo";
import { abrirApuestaSchema } from "@/app/utils/panel/schemas";
import { noticeClassicChange } from "@/app/utils/predictionNotices";

export const dynamic = "force-dynamic";

// Abre una predicción con puntos (Classic). El mínimo y el máximo NO se eligen
// aquí: son los de la plantilla de la que sale (los pone el admin) o los de
// serie. Con `segundos` se cierra sola; sin él, hasta que se cierre a mano.
export const POST = directoAction("abrir-apuesta", abrirApuestaSchema, async (input, user) => {
  const template = input.plantillaId
    ? (await listClassicPredictionsForAdmin()).templates.find((item) => item.id === input.plantillaId)
    : undefined;

  const { id } = await createClassicPrediction(
    {
      title: input.titulo,
      options: input.opciones,
      minBet: template?.minBet ?? CLASSIC_DEFAULT_MIN_BET,
      maxBet: template?.maxBet ?? CLASSIC_DEFAULT_MAX_BET,
      lockMode: input.segundos === null ? "manual" : "timer",
      seconds: input.segundos ?? undefined,
      slotId: input.slotId ?? null,
      slotBet: null,
    },
    user.username
  );
  after(() => noticeClassicChange(id, "open"));
  return { id, titulo: input.titulo, opciones: input.opciones.length, segundos: input.segundos };
});
