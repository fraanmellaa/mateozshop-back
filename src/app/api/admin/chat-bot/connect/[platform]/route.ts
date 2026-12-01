import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { BOT_PLATFORMS, type BotPlatform, botMissingEnv, createBotAuthUrl } from "@/app/utils/chat/botAccount";

export const dynamic = "force-dynamic";

// «Conectar Kick» / «Conectar Twitch» de Ajustes → Bot del chat. Navegación del
// navegador (con la cookie de admin): lleva al OAuth de la plataforma, donde hay
// que entrar con la cuenta del bot (mateozshop), no con la del canal.
export async function GET(request: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const platform = (await params).platform as BotPlatform;
  if (!BOT_PLATFORMS.includes(platform)) {
    return NextResponse.json({ success: false, error: "INVALID_PLATFORM" }, { status: 400 });
  }

  if (botMissingEnv(platform).length > 0) {
    const back = new URL("/settings", request.url);
    back.searchParams.set("bot_error", "MISSING_ENV");
    return NextResponse.redirect(back);
  }
  return NextResponse.redirect(await createBotAuthUrl(platform));
}
