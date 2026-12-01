import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { BOT_PLATFORMS, BotAccountError, type BotPlatform, completeBotConnection } from "@/app/utils/chat/botAccount";

export const dynamic = "force-dynamic";

// Vuelta del OAuth de la cuenta del bot. Exige la sesión de admin (el redirect
// llega con la cookie). Guarda los tokens y vuelve a Ajustes; los tokens no se
// enseñan ni se devuelven en ningún sitio.
export async function GET(request: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const platform = (await params).platform as BotPlatform;
  if (!BOT_PLATFORMS.includes(platform)) {
    return NextResponse.json({ success: false, error: "INVALID_PLATFORM" }, { status: 400 });
  }

  const back = new URL("/settings", request.url);
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  if (request.nextUrl.searchParams.get("error") || !code || !state) {
    back.searchParams.set("bot_error", "AUTHORIZATION_DENIED");
    return NextResponse.redirect(back);
  }

  try {
    await completeBotConnection(platform, code, state);
    back.searchParams.set("bot_connected", platform);
  } catch (error) {
    if (!(error instanceof BotAccountError)) console.error("Chat bot connection failed:", error);
    back.searchParams.set("bot_error", error instanceof BotAccountError ? error.code : "INTERNAL_SERVER_ERROR");
  }
  return NextResponse.redirect(back);
}
