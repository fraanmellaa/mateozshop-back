import { after } from "next/server";

import { directoAction } from "@/app/utils/panel/directo";
import { abrirBonoSchema } from "@/app/utils/panel/schemas";
import { noticeBonusChange } from "@/app/utils/predictionNotices";
import { createStreamPrediction } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// Abre el «¿cuánto paga el bono?» (predicción de número, en €) con su tiempo
// para votar. El premio y el máximo por directo son los de los ajustes del
// admin. Si ya hay una en marcha, devuelve el estado sin abrir otra.
export const POST = directoAction("abrir-bono", abrirBonoSchema, async (input, user) => {
  const { id } = await createStreamPrediction(
    {
      question: input.titulo,
      kind: "number",
      unit: "€",
      slotId: input.slotId ?? null,
      slotBet: input.apuesta ?? null,
      voteSeconds: input.segundos,
    },
    user.username
  );
  after(() => noticeBonusChange(id, "open"));
  return { id, titulo: input.titulo, segundos: input.segundos };
});
