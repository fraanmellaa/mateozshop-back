import { after } from "next/server";

import { resolveClassicPrediction } from "@/app/utils/classicPredictions";
import { classicIndexOfLetter } from "@/app/utils/classicPredictions/schema";
import { directoAction } from "@/app/utils/panel/directo";
import { ganadoraApuestaSchema } from "@/app/utils/panel/schemas";
import { noticeClassicChange } from "@/app/utils/predictionNotices";

export const dynamic = "force-dynamic";

// Dice qué opción ha ganado y reparte el bote. Repetirlo no paga dos veces.
export const POST = directoAction("ganadora-apuesta", ganadoraApuestaSchema, async ({ id, opcion }, user) => {
  const data = await resolveClassicPrediction(id, classicIndexOfLetter(opcion), user.username);
  if (!data.duplicate) after(() => noticeClassicChange(id, { resolved: data }));
  return { id, opcion: opcion.toUpperCase(), total: data.total, ganadores: data.winners };
});
