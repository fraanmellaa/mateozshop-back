import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { CHAT_ERROR_TEXT, ChatError, getChat, sendModChatMessage, setChatStatus } from "@/app/utils/verification/chat";

// Una conversación del chat de soporte de capturas, desde el panel.
//   GET ?after=ID      mensajes (los marca como leídos por el equipo) y las solicitudes del usuario
//   POST { mensaje }   contestar
//   PATCH { status }   cerrar o reabrir

type Params = { params: Promise<{ userId: string }> };
const noStore = { "Cache-Control": "no-store" };

const userIdOf = async (params: Params["params"]) => {
  const id = Number((await params).userId);
  return Number.isInteger(id) && id > 0 ? id : null;
};

function failure(error: unknown) {
  if (error instanceof ChatError) {
    return NextResponse.json({ success: false, error: error.code, mensaje: CHAT_ERROR_TEXT[error.code] }, { status: error.status });
  }
  console.error("Error in verification chat (panel):", error);
  return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
}

export async function GET(request: NextRequest, { params }: Params) {
  const admin = await requireAdmin();
  if (!admin) return adminUnauthorized();
  const userId = await userIdOf(params);
  if (!userId) return NextResponse.json({ success: false, error: "INVALID_REQUEST" }, { status: 400 });
  const after = Math.max(0, Number(request.nextUrl.searchParams.get("after")) || 0);
  try {
    const chat = await getChat(userId, "mod", after);
    // Con la conversación entera, también quién es y sus solicitudes (para contestar con contexto).
    let user = null;
    let requests: unknown[] = [];
    if (after === 0) {
      const [userRes, reqRes] = await Promise.all([
        getSupabaseAdmin().from("users").select("id, username, discord_id, kick_username, twitch_username").eq("id", userId).limit(1),
        getSupabaseAdmin()
          .from("verification_requests")
          .select("id, casino, casino_username, status, note, created_at, reviewed_at")
          .eq("user_id", userId)
          .order("created_at", { ascending: false })
          .limit(10),
      ]);
      user = userRes.data?.[0] ?? null;
      requests = reqRes.data ?? [];
    }
    return NextResponse.json({ success: true, data: { ...chat, user, requests } }, { headers: noStore });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: NextRequest, { params }: Params) {
  const admin = await requireAdmin();
  if (!admin) return adminUnauthorized();
  const userId = await userIdOf(params);
  if (!userId) return NextResponse.json({ success: false, error: "INVALID_REQUEST" }, { status: 400 });
  try {
    const body = (await request.json().catch(() => null)) as { mensaje?: unknown } | null;
    return NextResponse.json({ success: true, data: await sendModChatMessage(userId, admin.username, body?.mensaje) });
  } catch (error) {
    return failure(error);
  }
}

const statusSchema = z.object({ status: z.enum(["open", "closed"]) });

export async function PATCH(request: NextRequest, { params }: Params) {
  const admin = await requireAdmin();
  if (!admin) return adminUnauthorized();
  const userId = await userIdOf(params);
  const parsed = statusSchema.safeParse(await request.json().catch(() => null));
  if (!userId || !parsed.success) return NextResponse.json({ success: false, error: "INVALID_REQUEST" }, { status: 400 });
  try {
    await setChatStatus(userId, parsed.data.status);
    return NextResponse.json({ success: true });
  } catch (error) {
    return failure(error);
  }
}
