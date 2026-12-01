import { NextResponse } from "next/server";

import { activeGoldenKnives, getShowKnifeChances, publicKnives } from "@/app/utils/lootBoxes/golden";

// Cuchillos que puede dar el dorado (tira y lista de la web). Sin unidades. La
// probabilidad solo sale si MateoZ la publica desde el panel (apagado por defecto).
export async function GET() {
  try {
    const [knives, show] = await Promise.all([activeGoldenKnives(), getShowKnifeChances()]);
    const result = publicKnives(knives, show);
    return NextResponse.json({ success: true, result }, { status: 200 });
  } catch (error) {
    console.error("Error fetching golden knives:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
