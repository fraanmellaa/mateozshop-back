import { NextRequest, NextResponse } from "next/server";

import { memoryRateLimit } from "@/app/utils/rateLimit";
import { getUserByDiscordId } from "@/app/utils/users";
import { CHAT_ERROR_TEXT, ChatError, getChat, getUserUnreadCount, sendUserChatMessage } from "@/app/utils/verification/chat";

// Chat de soporte de la verificación, lado del usuario (lo llama la web con su
// bearer). `[id]` es el id de Discord, como en el resto de /api/user.
//   GET ?after=ID   mensajes nuevos (y los marca como leídos)
//   GET ?unread=1   solo cuántos mensajes nuevos tiene (para el punto del menú)
//   POST { mensaje }

const noStore = { "Cache-Control": "no-store" };

function chatFailure(error: unknown) {
  if (error instanceof ChatError) {
    return NextResponse.json(
      { success: false, error: error.code, mensaje: CHAT_ERROR_TEXT[error.code] },
      { status: error.status, headers: noStore }
    );
  }
  console.error("Error in verification chat:", error);
  return NextResponse.json(
    { success: false, error: "INTERNAL_SERVER_ERROR", mensaje: "No se ha podido cargar el chat. Prueba en un momento." },
    { status: 500, headers: noStore }
  );
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: discordId } = await params;
  try {
    const user = await getUserByDiscordId(discordId);
    if (!user) return NextResponse.json({ success: false, error: "USER_NOT_FOUND" }, { status: 404, headers: noStore });
    if (request.nextUrl.searchParams.get("unread") === "1") {
      return NextResponse.json({ success: true, data: { unread: await getUserUnreadCount(user.id) } }, { headers: noStore });
    }
    const after = Math.max(0, Number(request.nextUrl.searchParams.get("after")) || 0);
    return NextResponse.json({ success: true, data: await getChat(user.id, "user", after) }, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: discordId } = await params;
  try {
    const user = await getUserByDiscordId(discordId);
    if (!user) return NextResponse.json({ success: false, error: "USER_NOT_FOUND" }, { status: 404, headers: noStore });
    if (user.is_banned) return NextResponse.json({ success: false, error: "USER_BANNED" }, { status: 403, headers: noStore });
    // Además del freno de la base de datos (1 cada 2 s): como mucho 10 por minuto.
    if (!memoryRateLimit(`verification-chat:${user.id}`, { max: 10, windowSeconds: 60 })) throw new ChatError("TOO_FAST", 429);
    const body = (await request.json().catch(() => null)) as { mensaje?: unknown } | null;
    const message = await sendUserChatMessage(user.id, body?.mensaje);
    return NextResponse.json({ success: true, data: message }, { headers: noStore });
  } catch (error) {
    return chatFailure(error);
  }
}
