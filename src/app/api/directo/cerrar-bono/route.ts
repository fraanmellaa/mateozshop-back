import { after } from "next/server";

import { directoAction } from "@/app/utils/panel/directo";
import { idSchema } from "@/app/utils/panel/schemas";
import { noticeBonusChange } from "@/app/utils/predictionNotices";
import { closeStreamPrediction } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// Cierra ya la votación del «¿cuánto paga?». Si ya estaba cerrada, no da error.
export const POST = directoAction("cerrar-bono", idSchema, async ({ id }) => {
  await closeStreamPrediction(id);
  after(() => noticeBonusChange(id, "close"));
  return { id };
});
