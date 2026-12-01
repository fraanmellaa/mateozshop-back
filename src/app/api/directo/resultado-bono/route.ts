import { after } from "next/server";

import { directoAction } from "@/app/utils/panel/directo";
import { resultadoBonoSchema } from "@/app/utils/panel/schemas";
import { resolveStreamPrediction, emitBonusEvent } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";
// Con empate, el aviso (Discord y chat) espera a que pare la ruleta del overlay.
export const maxDuration = 30;

// Da el resultado del «¿cuánto paga?»: elige al ganador y le paga. Repetirlo
// no paga dos veces.
export const POST = directoAction("resultado-bono", resultadoBonoSchema, async ({ id, euros }) => {
  await resolveStreamPrediction(id, { number: euros });
  after(() => emitBonusEvent(id));
  return { id, euros };
});
