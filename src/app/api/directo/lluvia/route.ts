import { after } from "next/server";

import { announceStreamPoints } from "@/app/utils/chat/announce";
import { type StreamPointsRefusal, grantStreamPoints } from "@/app/utils/economy/rain";
import { DirectoRefusal, directoAction } from "@/app/utils/panel/directo";
import { lluviaSchema } from "@/app/utils/panel/schemas";

export const dynamic = "force-dynamic";
// El aviso en el chat va en segundo plano y puede esperar unos segundos.
export const maxDuration = 60;

const MOTIVOS: Record<StreamPointsRefusal, string> = {
  DAILY_CAP: "Ya se ha llegado al tope diario de puntos.",
  NOT_LIVE: "Solo se puede con el directo encendido.",
  INVALID_AMOUNT: "Esa cantidad no vale.",
  TOO_FAST: "Acabas de lanzar una: espera unos segundos.",
  DISABLED: "Los puntos en directo están desactivados.",
  MIGRATION_MISSING: "Falta aplicar la migración 0048 en Supabase.",
};

// Lluvia de puntos: la misma función que el Stream Deck y `!lluvia`, con el
// mismo tope diario por persona. Los mods, solo con el directo en marcha; el
// admin (MateoZ) también sin directo, como con su Stream Deck. Quien ya ha
// llegado al tope no cobra nada más (si lo pedido no cabe, se da lo que queda).
export const POST = directoAction("lluvia", lluviaSchema, async ({ puntos }, user) => {
  const result = await grantStreamPoints({
    points: puntos,
    issuer: { platform: "streamdeck", id: `panel:${user.username}` },
    allowOffline: user.role === "admin",
  });
  if (!result.ok) throw new DirectoRefusal(MOTIVOS[result.reason], result.reason === "INVALID_AMOUNT" ? 400 : 409);
  // El mismo mensaje en el chat que con el comando (en segundo plano).
  if (result.live) after(() => announceStreamPoints(result));
  return { puntos: result.points, personas: result.recipients, quedan: result.left };
});
