import { after } from "next/server";

import { directoAction } from "@/app/utils/panel/directo";
import { resultadoBonoSchema } from "@/app/utils/panel/schemas";
import { noticeBonusChange } from "@/app/utils/predictionNotices";
import { resolveStreamPrediction } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// Da el resultado del «¿cuánto paga?»: elige al ganador y le paga. Repetirlo
// no paga dos veces.
export const POST = directoAction("resultado-bono", resultadoBonoSchema, async ({ id, euros }) => {
  await resolveStreamPrediction(id, { number: euros });
  after(() => noticeBonusChange(id, "resolve"));
  return { id, euros };
});
