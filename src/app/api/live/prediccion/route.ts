import { NextResponse } from "next/server";

import { getClassicOverlayPrediction } from "@/app/utils/classicPredictions";
import { betOverlay, bonusOverlay, shortCache } from "@/app/utils/overlays";
import { noStore } from "@/app/utils/streamKeys";
import { getStreamOverlayPrediction, hideTieWinner } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// GET /api/live/prediccion  (lo consume el front con su bearer)
// → { success: true, result: { apuesta, bono } }: lo mismo que leen los
// overlays (/api/overlay/apuesta y /api/overlay/bono) y el bot de Discord
// (/api/discord/estado). La web lo enseña mientras hay directo. Solo lee.
const load = shortCache(async () => {
  const [apuesta, bono] = await Promise.all([getClassicOverlayPrediction(60), getStreamOverlayPrediction(60)]);
  return { apuesta: betOverlay(apuesta), bono: bonusOverlay(hideTieWinner(bono)) };
});

export async function GET() {
  try {
    return NextResponse.json({ success: true, result: await load() }, { headers: noStore });
  } catch (error) {
    console.error("Error reading live prediction:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500, headers: noStore });
  }
}
