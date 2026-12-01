import { NextRequest, NextResponse } from "next/server";

import { noStore, unauthorized } from "@/app/utils/panel/directo";
import { getPanelUser } from "@/app/utils/panel/session";
import { searchSlots } from "@/app/utils/slots";

export const dynamic = "force-dynamic";

// Buscador de slots para elegir el bono: GET /api/directo/slots?q=gates
export async function GET(request: NextRequest) {
  if (!(await getPanelUser(request))) return unauthorized();

  try {
    const slots = await searchSlots(request.nextUrl.searchParams.get("q") ?? "", 20);
    return NextResponse.json(
      {
        success: true,
        slots: slots.map((slot) => ({ id: slot.id, nombre: slot.name, proveedor: slot.provider, imagen: slot.imageUrl })),
      },
      { headers: noStore }
    );
  } catch (error) {
    console.error("[DIRECTO] slots falló:", error);
    return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500, headers: noStore });
  }
}
