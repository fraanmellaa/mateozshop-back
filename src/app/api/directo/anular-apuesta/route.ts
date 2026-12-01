import { after } from "next/server";

import { cancelClassicPrediction } from "@/app/utils/classicPredictions";
import { directoAction } from "@/app/utils/panel/directo";
import { idSchema } from "@/app/utils/panel/schemas";
import { noticeClassicChange } from "@/app/utils/predictionNotices";

export const dynamic = "force-dynamic";

// Anula la predicción con puntos y devuelve a cada uno lo que puso.
export const POST = directoAction("anular-apuesta", idSchema, async ({ id }, user) => {
  const data = await cancelClassicPrediction(id, user.username);
  if (!data.duplicate) after(() => noticeClassicChange(id, "cancel"));
  return { id, devuelto: data.refunded };
});
