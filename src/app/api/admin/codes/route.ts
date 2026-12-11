import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { addCodes, CodesConflictError, CodesTargetError, markCodeUsed } from "@/app/utils/codes";

const bodySchema = z.object({
  type: z.enum(["product", "giveaway"]),
  id: z.number().int().positive(),
  codes: z.array(z.string().trim().min(1).max(500)).min(1).max(10_000),
});

/** Añade códigos a un premio de la tienda o a un sorteo abierto. */
export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos no válidos" }, { status: 400 });
  }

  try {
    const result = await addCodes(parsed.data.type, parsed.data.id, parsed.data.codes);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof CodesConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof CodesTargetError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Error adding codes:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}

const markSchema = z.object({
  type: z.enum(["product", "giveaway"]),
  id: z.number().int().positive(),
  code: z.string().trim().min(1).max(500),
});

/** Marca como usado un código que se entregó a mano. */
export async function PATCH(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();

  const parsed = markSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Datos no válidos" }, { status: 400 });
  }

  try {
    await markCodeUsed(parsed.data.type, parsed.data.id, parsed.data.code);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof CodesConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof CodesTargetError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    console.error("Error marking code used:", error);
    return NextResponse.json({ error: "Error interno del servidor" }, { status: 500 });
  }
}
