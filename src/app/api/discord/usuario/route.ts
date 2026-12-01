import { NextRequest } from "next/server";

import { botError, botOk, findDiscordUser, isDiscordId, refuseBotRequest } from "@/app/utils/discord/bot";

export const dynamic = "force-dynamic";

// GET /api/discord/usuario?discordId=…  (cabecera x-bot-key)
// → { vinculado, nombre, puntos, verificado, puntosVip }
// `vinculado: false` si no hay cuenta con ese Discord o está baneada.
export async function GET(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const discordId = request.nextUrl.searchParams.get("discordId");
  if (!isDiscordId(discordId)) return botError("PETICION", "falta discordId", 400);

  try {
    const user = await findDiscordUser(discordId);
    if (!user || user.banned) {
      return botOk({ vinculado: false, nombre: null, puntos: 0, verificado: false, puntosVip: 0 });
    }
    return botOk({
      vinculado: true,
      nombre: user.username,
      puntos: user.points,
      verificado: user.verified,
      puntosVip: user.verified ? user.vipPoints : 0,
    });
  } catch (error) {
    console.error("Discord bot: error reading user:", error);
    return botError("ERROR", "error interno", 500);
  }
}
