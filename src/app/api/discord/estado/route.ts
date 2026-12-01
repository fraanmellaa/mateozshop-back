import { NextRequest } from "next/server";

import { getClassicOverlayPrediction } from "@/app/utils/classicPredictions";
import { botError, botOk, refuseBotRequest } from "@/app/utils/discord/bot";
import { betOverlay, bonusOverlay, shortCache } from "@/app/utils/overlays";
import { getStreamOverlayPrediction, hideTieWinner } from "@/app/utils/streamPredictions";

export const dynamic = "force-dynamic";

// GET /api/discord/estado  (cabecera x-bot-key)
// → { apuesta, bono }: lo mismo que /api/overlay/apuesta y /api/overlay/bono
// (con el `id` de cada predicción). Sin ninguna: { "estado": "nada" }.
const load = shortCache(async () => {
  const [apuesta, bono] = await Promise.all([getClassicOverlayPrediction(60), getStreamOverlayPrediction(60)]);
  return { apuesta: betOverlay(apuesta), bono: bonusOverlay(hideTieWinner(bono)) };
});

export async function GET(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  try {
    return botOk(await load());
  } catch (error) {
    console.error("Discord bot: error reading state:", error);
    return botError("ERROR", "error interno", 500);
  }
}
