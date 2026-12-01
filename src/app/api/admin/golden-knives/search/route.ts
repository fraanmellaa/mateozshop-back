import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { searchKnifeSkins } from "@/app/utils/lootBoxes/golden";

// Busca la imagen de un cuchillo en el JSON público de ByMykel/CSGO-API.
export async function GET(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 80);
  try {
    return NextResponse.json({ success: true, result: await searchKnifeSkins(q) });
  } catch (error) {
    console.error("Error searching knife skins:", error instanceof Error ? error.message : error);
    return NextResponse.json(
      { success: false, error: "SEARCH_FAILED", message: "No se ha podido buscar ahora; pega la URL de la imagen a mano." },
      { status: 502 }
    );
  }
}
