import { NextRequest, NextResponse } from "next/server";

import { getClassicOverlayPrediction } from "@/app/utils/classicPredictions";
import { OVERLAY_RESULT_SECONDS, betOverlay, shortCache } from "@/app/utils/overlays";
import { noStore, refuseStreamRequest } from "@/app/utils/streamKeys";

export const dynamic = "force-dynamic";

// Lo consulta el overlay de OBS (/overlay/apuestas.html) cada 2 segundos:
//   GET /api/overlay/apuesta?key=OVERLAY_KEY
// Devuelve la predicción Classic abierta o, durante unos segundos, la última resuelta (el overlay la enseña 5 s).
// Sin ninguna: { "estado": "nada" }. Solo lee.
const load = shortCache(async () => betOverlay(await getClassicOverlayPrediction(OVERLAY_RESULT_SECONDS)));

export async function GET(request: NextRequest) {
  const refused = refuseStreamRequest(request, "OVERLAY_KEY");
  if (refused) return refused;

  try {
    return NextResponse.json(await load(), { headers: noStore });
  } catch (error) {
    console.error("Error reading overlay (apuesta):", error);
    return NextResponse.json({ error: "error" }, { status: 500, headers: noStore });
  }
}
