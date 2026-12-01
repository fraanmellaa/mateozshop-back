import { NextResponse } from "next/server";

import { activeGoldenKnives, toPublicKnife } from "@/app/utils/lootBoxes/golden";

// Cuchillos que puede dar el dorado (para la tira de la web). Sin pesos de
// premio ni unidades: MateoZ no publica probabilidades.
export async function GET() {
  try {
    const result = (await activeGoldenKnives()).map(toPublicKnife);
    return NextResponse.json({ success: true, result }, { status: 200 });
  } catch (error) {
    console.error("Error fetching golden knives:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
