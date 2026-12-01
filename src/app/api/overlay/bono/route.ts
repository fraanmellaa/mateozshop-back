import { NextRequest, NextResponse } from "next/server";

import { getStreamOverlayPrediction } from "@/app/utils/streamPredictions";
import { bonusOverlay, shortCache } from "@/app/utils/overlays";
import { noStore, refuseStreamRequest } from "@/app/utils/streamKeys";

export const dynamic = "force-dynamic";

// Lo consulta el overlay de OBS (/overlay/bono.html) cada 2 segundos:
//   GET /api/overlay/bono?key=OVERLAY_KEY
// Devuelve la predicción «¿cuánto paga?» abierta o, durante 60 s, la última resuelta.
// Sin ninguna: { "estado": "nada" }. Solo lee.
const load = shortCache(async () => bonusOverlay(await getStreamOverlayPrediction(60)));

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
