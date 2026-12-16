import { after } from "next/server";

import { directoAction } from "@/app/utils/panel/directo";
import { abrirBonoSchema } from "@/app/utils/panel/schemas";
import { createStreamPrediction, emitBonusEvent } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// Abre el «¿cuánto paga el bono?» (predicción de número, en €) con su tiempo
// para votar. El premio se elige al abrir (si no, el de los ajustes; un mod,
// como mucho el de los ajustes); el
// máximo por directo es el de los ajustes del
// admin. Si ya hay una en marcha, devuelve el estado sin abrir otra. Los mods,
// solo con el directo en marcha; el admin (MateoZ) también sin directo, para probar.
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
    user.username,
    { allowOffline: user.role === "admin", winnerPoints: input.premio, capToDefault: user.role !== "admin" }
  );
  after(() => emitBonusEvent(id));
  return { id, titulo: input.titulo, segundos: input.segundos, premio: user.role === "admin" ? (input.premio ?? null) : null };
});
