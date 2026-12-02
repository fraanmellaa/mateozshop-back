import { NextRequest, NextResponse } from "next/server";

import { runChatTimers } from "@/app/utils/chat/timers";
import { requireCron } from "@/app/utils/cronAuth";

export const maxDuration = 60;

/** GET /api/cron/chat/timers (cada minuto): el timer del bot en cada chat en directo, si le toca. */
export async function GET(request: NextRequest) {
  const unauthorized = requireCron(request);
  if (unauthorized) return unauthorized;

  try {
    const result = await runChatTimers();
    return NextResponse.json({ success: true, timestamp: new Date().toISOString(), result });
  } catch (error) {
    console.error("[CRON] Error en los timers del chat:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
