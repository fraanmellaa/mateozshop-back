import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { PANEL_MOD_MESSAGES, PanelModError, createMod, listMods, modSchema } from "@/app/utils/panel/mods";

const fail = (error: unknown, context: string) => {
  if (error instanceof PanelModError) {
    return NextResponse.json(
      { success: false, code: error.code, error: PANEL_MOD_MESSAGES[error.code] ?? error.code },
      { status: error.status }
    );
  }
  console.error(`${context}:`, error);
  return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500 });
};

// Mods del panel del directo. Solo el admin. La contraseña (ni su hash) no sale nunca.
export async function GET() {
  if (!(await requireAdmin())) return adminUnauthorized();
  try {
    return NextResponse.json({ success: true, data: await listMods() });
  } catch (error) {
    return fail(error, "Error listing mods");
  }
}

// Añade un mod: usuario y contraseña (12 caracteres como mínimo).
export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const parsed = modSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || "Datos no válidos" },
      { status: 400 }
    );
  }
  try {
    return NextResponse.json({ success: true, data: await createMod(parsed.data) }, { status: 201 });
  } catch (error) {
    return fail(error, "Error creating mod");
  }
}
