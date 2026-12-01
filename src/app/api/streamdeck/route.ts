import { NextRequest, NextResponse, after } from "next/server";

import { announceStreamPoints } from "@/app/utils/chat/announce";
import { type StreamPointsRefusal, grantStreamPoints } from "@/app/utils/economy/rain";
import { noStore, refuseStreamRequest } from "@/app/utils/streamKeys";

export const dynamic = "force-dynamic";
// El aviso en el chat va en segundo plano y puede esperar unos segundos.
export const maxDuration = 60;

// Botones del Stream Deck: GET /api/streamdeck?puntos=50&key=STREAMDECK_KEY
// Reparte esa cantidad a cada espectador que cumple la regla de presencia, igual
// que `!lluvia 50` en el chat y con el mismo tope diario. El Stream Deck es del
// streamer, así que funciona también sin directo (solo sale la animación: sin
// directo no hay nadie sumando puntos). Es un GET porque la
// acción «Sitio web» del Stream Deck no sabe hacer otra cosa.
//
// Respuesta: { ok: true, dados, personas, quedan_hoy } o { ok: false, motivo }.
//   dados      puntos por persona que se han dado (menos de lo pedido si no cabía)
//   personas   cuántas personas han cobrado
//   quedan_hoy lo que queda del tope diario

const MOTIVOS: Record<StreamPointsRefusal, string> = {
  DAILY_CAP: "tope diario alcanzado",
  NOT_LIVE: "no hay directo",
  INVALID_AMOUNT: "cantidad no válida",
  TOO_FAST: "repetido: espera unos segundos",
  DISABLED: "desactivado",
  MIGRATION_MISSING: "falta aplicar la migración 0048",
};

const reply = (body: Record<string, unknown>, status: number) =>
  NextResponse.json(body, { status, headers: noStore });

export async function GET(request: NextRequest) {
  const refused = refuseStreamRequest(request, "STREAMDECK_KEY");
  if (refused) return refused;

  const raw = request.nextUrl.searchParams.get("puntos") ?? "";
  const points = /^\d{1,7}$/.test(raw) ? Number(raw) : 0;
  if (points < 1) return reply({ ok: false, motivo: MOTIVOS.INVALID_AMOUNT }, 400);

  try {
    const result = await grantStreamPoints({
      points,
      issuer: { platform: "streamdeck", id: "streamdeck" },
      allowOffline: true,
    });
    if (!result.ok) {
      return reply(
        { ok: false, motivo: MOTIVOS[result.reason], ...(typeof result.left === "number" ? { quedan_hoy: result.left } : {}) },
        result.reason === "INVALID_AMOUNT" ? 400 : 409
      );
    }
    // El mismo mensaje en el chat que con el comando (en segundo plano).
    if (result.live) after(() => announceStreamPoints(result));
    return reply({ ok: true, dados: result.points, personas: result.recipients, quedan_hoy: result.left }, 200);
  } catch (error) {
    console.error("Error granting stream points:", error);
    return reply({ ok: false, motivo: "error" }, 500);
  }
}
