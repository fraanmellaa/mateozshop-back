import { NextRequest, NextResponse } from "next/server";

import { getStreamOverlayPrediction } from "@/app/utils/streamPredictions";
import { OVERLAY_RESULT_SECONDS, bonusOverlay, shortCache } from "@/app/utils/overlays";
import { noStore, refuseStreamRequest } from "@/app/utils/streamKeys";

export const dynamic = "force-dynamic";

// Lo consulta el overlay de OBS (/overlay/bono.html) cada 2 segundos:
//   GET /api/overlay/bono?key=OVERLAY_KEY
// Devuelve la predicción «¿cuánto paga?» abierta o, durante unos segundos, la última resuelta (el overlay la enseña 5 s).
// Sin ninguna: { "estado": "nada" }. Solo lee.
const load = shortCache(async () => bonusOverlay(await getStreamOverlayPrediction(OVERLAY_RESULT_SECONDS)));

export async function GET(request: NextRequest) {
  const refused = refuseStreamRequest(request, "OVERLAY_KEY");
  if (refused) return refused;

  try {
    return NextResponse.json(await load(), { headers: noStore });
  } catch (error) {
    console.error("Error reading overlay (bono):", error);
    return NextResponse.json({ error: "error" }, { status: 500, headers: noStore });
  }
}
