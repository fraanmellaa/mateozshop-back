import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { deleteGoldenKnife, updateGoldenKnife } from "@/app/utils/lootBoxes/golden";
import { adminErrorResponse, invalidId, parseId, readJson } from "@/app/utils/lootBoxes/http";

type Params = { params: Promise<{ id: string }> };

export async function PUT(request: NextRequest, { params }: Params) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const id = parseId((await params).id);
  if (!id) return invalidId();
  try {
    return NextResponse.json({ success: true, result: await updateGoldenKnife(id, await readJson(request)) });
  } catch (error) {
    return adminErrorResponse(error, "Error updating golden knife");
  }
}

export async function DELETE(_request: NextRequest, { params }: Params) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const id = parseId((await params).id);
  if (!id) return invalidId();
  try {
    await deleteGoldenKnife(id);
    return NextResponse.json({ success: true });
  } catch (error) {
    return adminErrorResponse(error, "Error deleting golden knife");
  }
}
