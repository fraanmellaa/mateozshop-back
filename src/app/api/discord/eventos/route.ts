import { NextRequest } from "next/server";

import { botError, botOk, refuseBotRequest } from "@/app/utils/discord/bot";
import { listStreamEvents } from "@/app/utils/streamEvents";

export const dynamic = "force-dynamic";

// GET /api/discord/eventos?desde=ID  (cabecera x-bot-key)
// → { eventos: [{ id, tipo, datos }], ultimo }
// Tipos: directo_on (datos.titulo), lluvia (datos.puntos), apuesta y bono
// (datos = lo mismo que el overlay, con `id`; al abrir, cerrar, resolver y
// anular). Sin `desde`: lista vacía y el último id.
export async function GET(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const raw = request.nextUrl.searchParams.get("desde");
  const since = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : null;

  try {
    return botOk(await listStreamEvents(since));
  } catch (error) {
    console.error("Discord bot: error reading events:", error);
    return botError("ERROR", "error interno", 500);
  }
}
