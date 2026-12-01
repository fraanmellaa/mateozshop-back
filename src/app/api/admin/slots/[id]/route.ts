import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { deleteSlot, slotSchema, updateSlot } from "@/app/utils/slots";

import { slotFail } from "../shared";

type Params = { params: Promise<{ id: string }> };

const parseId = (raw: string) => (/^\d{1,15}$/.test(raw) ? Number(raw) : null);
const badId = () => NextResponse.json({ success: false, error: "ID no válido" }, { status: 400 });

// Editar (nombre, proveedor, imagen, ocultar) o borrar un slot.
export async function PUT(request: NextRequest, { params }: Params) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const id = parseId((await params).id);
  if (id === null) return badId();
  const parsed = slotSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Datos no válidos" }, { status: 400 });
  }
  try {
    return NextResponse.json({ success: true, data: await updateSlot(id, parsed.data) });
  } catch (error) {
    return slotFail(error, "Error updating slot");
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const id = parseId((await params).id);
  if (id === null) return badId();
  try {
    await deleteSlot(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return slotFail(error, "Error deleting slot");
  }
}
