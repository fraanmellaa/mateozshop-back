import { after } from "next/server";

import { lockClassicPrediction } from "@/app/utils/classicPredictions";
import { directoAction } from "@/app/utils/panel/directo";
import { idSchema } from "@/app/utils/panel/schemas";
import { noticeClassicChange } from "@/app/utils/predictionNotices";

export const dynamic = "force-dynamic";

// Cierra las apuestas: ya no se puede jugar y queda esperando el resultado,
// sin límite de tiempo (un bonus hunt se resuelve al final del directo).
export const POST = directoAction("cerrar-apuesta", idSchema, async ({ id }, user) => {
  await lockClassicPrediction(id, user.username);
  after(() => noticeClassicChange(id, "lock"));
  return { id };
});
