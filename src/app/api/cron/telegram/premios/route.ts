import { NextRequest, NextResponse } from "next/server";

import { requireCron } from "@/app/utils/cronAuth";
import { avisarPremiosNuevos } from "@/app/utils/orders/telegram";
import { avisarVerificacionesNuevas } from "@/app/utils/verification/telegram";
import { asegurarPerfilBot, asegurarWebhookPremios } from "@/lib/telegram/premios";

/**
 * GET /api/cron/telegram/premios
 * Registra el webhook y el perfil del bot si hace falta y avisa por Telegram de
 * los premios canjeados o ganados y de las verificaciones nuevas.
 */
export async function GET(request: NextRequest) {
  const unauthorized = requireCron(request);
  if (unauthorized) return unauthorized;

  try {
    const [webhook, perfil] = await Promise.all([asegurarWebhookPremios(), asegurarPerfilBot()]);
    const premios = await avisarPremiosNuevos();
    const verificaciones = await avisarVerificacionesNuevas();
    return NextResponse.json({ success: true, webhook, perfil, premios, verificaciones }, { status: 200 });
  } catch (error) {
    console.error("[CRON] Error avisando premios por Telegram:", error);
    return NextResponse.json(
      { success: false, error: "INTERNAL_SERVER_ERROR" },
      { status: 500 }
    );
  }
}
