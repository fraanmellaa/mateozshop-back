import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { listChatInbox } from "@/app/utils/verification/chat";

// Bandeja del chat de soporte de capturas: conversaciones (abiertas por defecto) con sus no leídos.
export async function GET(request: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return adminUnauthorized();
  const raw = request.nextUrl.searchParams.get("status");
  const status = raw === "closed" || raw === "all" ? raw : "open";
  try {
    return NextResponse.json({ success: true, data: await listChatInbox(status) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Error listing verification chats:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
