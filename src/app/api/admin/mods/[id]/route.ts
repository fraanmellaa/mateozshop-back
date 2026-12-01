import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { PANEL_MOD_MESSAGES, PanelModError, setModActive } from "@/app/utils/panel/mods";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({ activo: z.boolean() });

// Desactiva (o vuelve a activar) a un mod. Desactivado, su sesión deja de
// valer en su siguiente petición.
export async function PATCH(request: NextRequest, { params }: Params) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const rawId = (await params).id;
  if (!/^\d{1,15}$/.test(rawId)) {
    return NextResponse.json({ success: false, error: "ID no válido" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Datos no válidos" }, { status: 400 });

  try {
    return NextResponse.json({ success: true, data: await setModActive(Number(rawId), parsed.data.activo) });
  } catch (error) {
    if (error instanceof PanelModError) {
      return NextResponse.json(
        { success: false, code: error.code, error: PANEL_MOD_MESSAGES[error.code] ?? error.code },
        { status: error.status }
      );
    }
    console.error("Error updating mod:", error);
    return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500 });
  }
}
