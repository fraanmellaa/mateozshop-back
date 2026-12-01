import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { createSlot, listSlots, slotSchema } from "@/app/utils/slots";

import { slotFail } from "./shared";

// Slots (bonos) del panel: la lista para elegir de qué bono va una predicción.
export async function GET() {
  if (!(await requireAdmin())) return adminUnauthorized();
  try {
    return NextResponse.json({ success: true, data: await listSlots() });
  } catch (error) {
    return slotFail(error, "Error listing slots");
  }
}

export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const parsed = slotSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Datos no válidos" }, { status: 400 });
  }
  try {
    return NextResponse.json({ success: true, data: await createSlot(parsed.data) }, { status: 201 });
  } catch (error) {
    return slotFail(error, "Error creating slot");
  }
}
