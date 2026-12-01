import { NextRequest, NextResponse } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { createGoldenKnife, listGoldenKnives } from "@/app/utils/lootBoxes/golden";
import { adminErrorResponse, readJson } from "@/app/utils/lootBoxes/http";

// «Dorados»: la lista de cuchillos que puede dar el dorado de las cajas.
export async function GET() {
  if (!(await requireAdmin())) return adminUnauthorized();
  try {
    return NextResponse.json({ success: true, result: await listGoldenKnives() });
  } catch (error) {
    return adminErrorResponse(error, "Error fetching golden knives");
  }
}

export async function POST(request: NextRequest) {
  if (!(await requireAdmin())) return adminUnauthorized();
  try {
    const knife = await createGoldenKnife(await readJson(request));
    return NextResponse.json({ success: true, result: knife }, { status: 201 });
  } catch (error) {
    return adminErrorResponse(error, "Error creating golden knife");
  }
}
