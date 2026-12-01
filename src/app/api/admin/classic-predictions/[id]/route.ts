import { NextRequest, NextResponse, after } from "next/server";

import { adminUnauthorized, requireAdmin } from "@/app/utils/auth";
import { cancelClassicPrediction, lockClassicPrediction, resolveClassicPrediction } from "@/app/utils/classicPredictions";
import { classicAdminActionSchema, optionOf } from "@/app/utils/classicPredictions/schema";
import { noticeClassicChange } from "@/app/utils/predictionNotices";

import { badId, fail, invalid, parseId } from "../shared";

type Params = { params: Promise<{ id: string }> };

// Acciones sobre una predicción (Classic): cerrar la votación (`lock`), dar el
// resultado y repartir el bote (`resolve` con `option`: la posición de la
// opción ganadora) o anularla y devolver los puntos (`cancel`). Cada una se
// avisa en el chat, en segundo plano.
export async function POST(request: NextRequest, { params }: Params) {
  const admin = await requireAdmin();
  if (!admin) return adminUnauthorized();

  const id = parseId((await params).id);
  if (id === null) return badId();

  const parsed = classicAdminActionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return invalid(parsed.error);

  try {
    const action = parsed.data;
    if (action.action === "lock") {
      await lockClassicPrediction(id, admin.username);
      after(() => noticeClassicChange(id, "lock"));
      return NextResponse.json({ success: true });
    }
    if (action.action === "cancel") {
      const data = await cancelClassicPrediction(id, admin.username);
      if (!data.duplicate) after(() => noticeClassicChange(id, "cancel"));
      return NextResponse.json({ success: true, data });
    }
    const option = optionOf(action);
    if (option === null) return NextResponse.json({ success: false, error: "Elige la opción ganadora" }, { status: 400 });
    const data = await resolveClassicPrediction(id, option, admin.username);
    if (!data.duplicate) after(() => noticeClassicChange(id, { resolved: data }));
    return NextResponse.json({ success: true, data });
  } catch (error) {
    return fail(error, "Error updating classic prediction");
  }
}
