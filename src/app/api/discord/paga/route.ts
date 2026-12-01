import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { botError, botOk, botRefusal, isDiscordId, refuseBotRequest, requireDiscordPlayer } from "@/app/utils/discord/bot";
import { TOO_FAST, voteRefusal } from "@/app/utils/predictionRefusals";
import { RATE_RULES, rateLimit } from "@/app/utils/rateLimit";
import { voteStreamPrediction } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  discordId: z.string().refine(isDiscordId),
  /** El número, con dos decimales como mucho. */
  numero: z
    .number()
    .min(0)
    .max(999_999_999)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6),
});

// POST /api/discord/paga  (cabecera x-bot-key)
//   { discordId, numero }
// → { ok: true, numero, unidad }
// Vota en la predicción «¿cuánto paga?» abierta. Un voto por persona: el segundo
// intento (también si el primero fue en el chat o en la extensión) da YA_VOTADO.
export async function POST(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return field === "numero"
      ? botError("OPCION", "ese número no vale", 400)
      : botError("PETICION", "petición no válida", 400);
  }

  try {
    const user = await requireDiscordPlayer(parsed.data.discordId);
    if (user instanceof NextResponse) return user;
    if (!(await rateLimit(`prediction:${user.id}`, RATE_RULES.prediction))) return botRefusal(TOO_FAST);

    try {
      const vote = await voteStreamPrediction(user.id, { number: parsed.data.numero }, "discord");
      return botOk({ ok: true, numero: vote.number, unidad: vote.unit });
    } catch (error) {
      const refusal = voteRefusal(error);
      if (refusal) return botRefusal(refusal);
      throw error;
    }
  } catch (error) {
    console.error("Discord bot: error voting:", error);
    return botError("ERROR", "error interno", 500);
  }
}
