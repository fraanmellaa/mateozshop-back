import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { getShowKnifeChances, setShowKnifeChances } from "@/app/utils/lootBoxes/golden";
import { adminErrorResponse, readJson } from "@/app/utils/lootBoxes/http";

// Interruptor «Enseñar probabilidades en la web» de la pestaña Dorados.
export async function GET() {
  if (!(await requireAdmin())) return adminUnauthorized();
  try {
    return NextResponse.json({ success: true, result: { showChances: await getShowKnifeChances() } });
  } catch (error) {
    return adminErrorResponse(error, "Error loading golden knives settings");
  }
}

export async function PUT(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();
  const body = (await readJson(request)) as { showChances?: unknown } | null;
  if (typeof body?.showChances !== "boolean") {
    return NextResponse.json({ success: false, error: "INVALID_REQUEST_BODY" }, { status: 400 });
  }
  try {
    await setShowKnifeChances(body.showChances);
    return NextResponse.json({ success: true, result: { showChances: body.showChances } });
  } catch (error) {
    return adminErrorResponse(error, "Error saving golden knives settings");
  }
}
