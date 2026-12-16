import { NextRequest, NextResponse } from "next/server";

import { requireCron } from "@/app/utils/cronAuth";
import { avisarPremiosNuevos } from "@/app/utils/orders/telegram";

/**
 * GET /api/cron/telegram/premios
 * Avisa por Telegram de los premios canjeados o ganados que aún no se avisaron.
 */
export async function GET(request: NextRequest) {
  const unauthorized = requireCron(request);
  if (unauthorized) return unauthorized;

  try {
    const result = await avisarPremiosNuevos();
    return NextResponse.json({ success: true, ...result }, { status: 200 });
  } catch (error) {
    console.error("[CRON] Error avisando premios por Telegram:", error);
    return NextResponse.json(
      { success: false, error: "INTERNAL_SERVER_ERROR" },
      { status: 500 }
    );
  }
}
