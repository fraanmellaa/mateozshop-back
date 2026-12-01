import { NextRequest, after } from "next/server";
import { z } from "zod";

import { announceStreamPoints } from "@/app/utils/chat/announce";
import { botError, botOk, isDiscordId, refuseBotRequest } from "@/app/utils/discord/bot";
import { type StreamPointsRefusal, grantStreamPoints } from "@/app/utils/economy/rain";
import { STREAM_POINTS_MAX } from "@/app/utils/economy/schema";

export const dynamic = "force-dynamic";
// El aviso en el chat va en segundo plano y puede esperar unos segundos.
export const maxDuration = 60;

const bodySchema = z.object({
  /** Puntos por persona. */
  puntos: z.number().int().min(1).max(STREAM_POINTS_MAX),
  /** Quién la lanza en Discord (para que su doble pulsación no reparta dos veces). */
  discordId: z.string().refine(isDiscordId).optional(),
  /** Id de la interacción de Discord: repetir la petición no reparte dos veces. */
  requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional(),
});

const MOTIVOS: Record<StreamPointsRefusal, { motivo: string; mensaje: string; status: number }> = {
  DAILY_CAP: { motivo: "TOPE", mensaje: "ya se ha llegado al tope diario de puntos", status: 409 },
  NOT_LIVE: { motivo: "SIN_DIRECTO", mensaje: "solo se puede con el directo encendido", status: 409 },
  INVALID_AMOUNT: { motivo: "CANTIDAD", mensaje: "esa cantidad no vale", status: 400 },
  TOO_FAST: { motivo: "PAUSA", mensaje: "acabas de lanzar una: espera unos segundos", status: 429 },
  DISABLED: { motivo: "PAUSA", mensaje: "los puntos en directo están desactivados ahora", status: 409 },
  MIGRATION_MISSING: { motivo: "ERROR", mensaje: "falta aplicar la migración 0048", status: 503 },
};

// POST /api/discord/lluvia  (cabecera x-bot-key)
//   { puntos, discordId?, requestId? }
// → { ok: true, dados, personas, quedan_hoy }
// Lluvia de puntos lanzada desde Discord. Es la MISMA función que `!lluvia`, el
// Stream Deck y el panel del directo, con el mismo tope diario por persona:
// todas suman al mismo tope. Solo con el directo en marcha.
//
// Quién puede lanzarla en Discord lo decide el bot (MateoZ y sus mods): aquí
// solo entra quien trae la clave del bot.
export async function POST(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return field === "puntos" ? botError("CANTIDAD", "esa cantidad no vale", 400) : botError("PETICION", "petición no válida", 400);
  }
  const { puntos, discordId, requestId } = parsed.data;

  try {
    const result = await grantStreamPoints({
      points: puntos,
      issuer: { platform: "discord", id: discordId ?? "discord" },
      // Un reintento con el mismo id no reparte dos veces. Si el bot no manda id,
      // se deduplica igual: mismo emisor y misma cantidad en la misma ventana de
      // 15 s es la misma lluvia.
      eventId: requestId
        ? `discord:${requestId}`
        : `discord:auto:${discordId ?? "bot"}:${puntos}:${Math.floor(Date.now() / 15_000)}`,
    });
    if (!result.ok) {
      const refusal = MOTIVOS[result.reason];
      return botError(refusal.motivo, refusal.mensaje, refusal.status);
    }
    // El mismo mensaje en el chat que con el comando (en segundo plano).
    after(() => announceStreamPoints(result));
    return botOk({ ok: true, dados: result.points, personas: result.recipients, quedan_hoy: result.left });
  } catch (error) {
    console.error("Discord bot: error granting stream points:", error);
    return botError("ERROR", "error interno", 500);
  }
}
