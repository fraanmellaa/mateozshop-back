import { NextRequest, NextResponse } from "next/server";

import { requireCron } from "@/app/utils/cronAuth";
import { avisarPremiosNuevos } from "@/app/utils/orders/telegram";
import { asegurarWebhookPremios } from "@/lib/telegram/premios";

/**
 * GET /api/cron/telegram/premios
 * Registra el webhook del bot si hace falta y avisa por Telegram de los premios
 * canjeados o ganados que aún no se avisaron.
 */
export async function GET(request: NextRequest) {
  const unauthorized = requireCron(request);
  if (unauthorized) return unauthorized;

  try {
    const webhook = await asegurarWebhookPremios();
    const result = await avisarPremiosNuevos();
    return NextResponse.json({ success: true, webhook, ...result }, { status: 200 });
  } catch (error) {
    console.error("[CRON] Error avisando premios por Telegram:", error);
    return NextResponse.json(
      { success: false, error: "INTERNAL_SERVER_ERROR" },
      { status: 500 }
    );
  }
}
