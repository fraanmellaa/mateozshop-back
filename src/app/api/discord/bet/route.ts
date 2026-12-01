import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { betOpenClassicPrediction, classicTitleIfSeveralOpen } from "@/app/utils/classicPredictions";
import { CLASSIC_MAX_BET_LIMIT, classicIndexOfLetter } from "@/app/utils/classicPredictions/schema";
import { botError, botOk, botRefusal, isDiscordId, refuseBotRequest, requireDiscordPlayer } from "@/app/utils/discord/bot";
import { TOO_FAST, betRefusal } from "@/app/utils/predictionRefusals";
import { RATE_RULES, rateLimit } from "@/app/utils/rateLimit";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  discordId: z.string().refine(isDiscordId),
  /** Letra de la opción: "A" … "F". */
  opcion: z.string().trim().regex(/^[A-Fa-f]$/),
  cantidad: z.union([z.number().int().min(1).max(CLASSIC_MAX_BET_LIMIT), z.literal("all")]),
  /** Id de la interacción de Discord: repetir la petición no cobra dos veces. */
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
});

// POST /api/discord/bet  (cabecera x-bot-key)
//   { discordId, opcion: "A", cantidad: 500 | "all", requestId }
// → { apostado, total, opcion, saldo }: lo puesto con esta petición, lo que
//   lleva en total, la letra y el saldo que le queda.
// Apuesta a la Classic abierta, con las mismas reglas que `!bet` en el chat.
export async function POST(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return field === "opcion"
      ? botError("OPCION", "esa opción no existe", 400)
      : botError("PETICION", "petición no válida", 400);
  }
  const { discordId, opcion, cantidad, requestId } = parsed.data;
  const all = cantidad === "all";
  const amount = all ? null : cantidad;

  try {
    const user = await requireDiscordPlayer(discordId);
    if (user instanceof NextResponse) return user;
    if (!(await rateLimit(`prediction:${user.id}`, RATE_RULES.prediction))) return botRefusal(TOO_FAST);

    try {
      const bet = await betOpenClassicPrediction(user.id, {
        option: classicIndexOfLetter(opcion),
        amount,
        all,
        requestId,
        origin: "discord",
      });
      // Con varias Classic abiertas, a cuál ha ido (la más nueva), para decirlo.
      const prediccion = await classicTitleIfSeveralOpen(bet.predictionId);
      return botOk({ apostado: bet.added, total: bet.amount, opcion: opcion.toUpperCase(), saldo: bet.balance, ...(prediccion ? { prediccion } : {}) });
    } catch (error) {
      const refusal = betRefusal(error, amount, user.points);
      if (refusal) return botRefusal(refusal);
      throw error;
    }
  } catch (error) {
    console.error("Discord bot: error betting:", error);
    return botError("ERROR", "error interno", 500);
  }
}
