import { NextRequest, NextResponse } from "next/server";

import { noStore, unauthorized } from "@/app/utils/panel/directo";
import { getPanelUser } from "@/app/utils/panel/session";
import { StreamPredictionError, previewStreamPrediction } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// Vista previa del resultado del «¿cuánto paga?», antes de confirmarlo:
//   GET /api/directo/vista-previa?id=12&euros=287.5
// → { ganador: { nombre, origen, numero } | null }. No cambia nada.
export async function GET(request: NextRequest) {
  if (!(await getPanelUser(request))) return unauthorized();

  const params = request.nextUrl.searchParams;
  const id = Number(params.get("id"));
  const euros = Number(params.get("euros"));
  if (!Number.isInteger(id) || id < 1 || !Number.isFinite(euros) || euros < 0 || euros > 999_999_999) {
    return NextResponse.json({ success: false, error: "Datos no válidos" }, { status: 400, headers: noStore });
  }

  try {
    const winner = await previewStreamPrediction(id, Math.round(euros * 100) / 100);
    return NextResponse.json(
      {
        success: true,
        ganador: winner ? { nombre: winner.name, origen: winner.origin, numero: winner.number } : null,
        // Empate a la misma distancia: el ganador se sortea al confirmar.
        empate: winner?.tied ?? null,
      },
      { headers: noStore }
    );
  } catch (error) {
    if (error instanceof StreamPredictionError) {
      // Sin la migración 0052 no hay vista previa: se confirma sin ella.
      return NextResponse.json({ success: true, ganador: null, sinVistaPrevia: true }, { headers: noStore });
    }
    console.error("[DIRECTO] vista previa falló:", error);
    return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500, headers: noStore });
  }
}
