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

  try {
    return NextResponse.json(await getStreamEvents(since), { headers: noStore });
  } catch (error) {
    console.error("Error reading stream events:", error);
    return NextResponse.json({ error: "error" }, { status: 500, headers: noStore });
  }
}
