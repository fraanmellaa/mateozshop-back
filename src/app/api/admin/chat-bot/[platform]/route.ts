import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { BOT_PLATFORMS, type BotPlatform, disconnectBot } from "@/app/utils/chat/botAccount";

// Desconecta la cuenta del bot de esa plataforma (borra sus tokens). El bot deja
// de escribir ahí hasta que se vuelva a conectar.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ platform: string }> }) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const platform = (await params).platform as BotPlatform;
  if (!BOT_PLATFORMS.includes(platform)) {
    return NextResponse.json({ success: false, error: "INVALID_PLATFORM" }, { status: 400 });
  }
  try {
    await disconnectBot(platform);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error disconnecting chat bot:", error);
    return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500 });
  }
}
