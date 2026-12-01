import { NextRequest, NextResponse } from "next/server";

import { getDirectoState, noStore, unauthorized } from "@/app/utils/panel/directo";
import { getPanelUser } from "@/app/utils/panel/session";

export const dynamic = "force-dynamic";

// Lo que pinta el panel del directo; la página lo pide cada 2 segundos. Sin
// sesión (admin o mod activo) no devuelve nada, ni siquiera si hay directo.
export async function GET(request: NextRequest) {
  const user = await getPanelUser(request);
  if (!user) return unauthorized();

  try {
    return NextResponse.json(
      { success: true, yo: { usuario: user.username, rol: user.role }, estado: await getDirectoState() },
      { headers: noStore }
    );
  } catch (error) {
    console.error("[DIRECTO] estado falló:", error);
    return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500, headers: noStore });
  }
}
