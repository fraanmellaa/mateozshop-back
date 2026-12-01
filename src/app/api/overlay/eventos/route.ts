import { NextRequest, NextResponse } from "next/server";

import { getStreamEvents } from "@/app/utils/economy/rain";
import { noStore, refuseStreamRequest } from "@/app/utils/streamKeys";

export const dynamic = "force-dynamic";

// Lo consulta el overlay de monedas de OBS cada 2 segundos:
//   GET /api/overlay/eventos?key=OVERLAY_KEY&desde=ID
// Devuelve { eventos: [{ id, tipo, puntos }], ultimo } con los repartos de id
// mayor que `desde`. Sin `desde`: lista vacía y el último id (al abrir OBS no
// se repite nada anterior). Solo lee.
export async function GET(request: NextRequest) {
  const refused = refuseStreamRequest(request, "OVERLAY_KEY");
  if (refused) return refused;

  const raw = request.nextUrl.searchParams.get("desde");
  const since = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : null;

  // Un fallo suelto de Supabase se reintenta una vez. Si vuelve a fallar, 503:
  // el overlay no toca su posición y lo vuelve a pedir a los 2 s, así que no se
  // pierde ni se repite ninguna lluvia.
  for (let attempt = 1; ; attempt++) {
    try {
      return NextResponse.json(await getStreamEvents(since), { headers: noStore });
    } catch (error) {
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      console.error("Error reading stream events:", error);
      return NextResponse.json({ error: "unavailable" }, { status: 503, headers: noStore });
    }
  }
}
