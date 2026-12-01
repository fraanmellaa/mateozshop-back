import { NextRequest } from "next/server";
import { z } from "zod";

import { registerHeartbeat } from "@/app/utils/economy/presence";
import { extensionError, requireExtensionUser } from "@/app/utils/extensionAuth";
import { extensionOk } from "@/app/utils/games/http";
import { memoryRateLimit } from "@/app/utils/rateLimit";

const bodySchema = z.object({ platform: z.enum(["kick", "twitch"]) });

// Latido de la extensión: lo manda cada 60 segundos mientras la pestaña del
// canal de MateoZ está visible y el vídeo se está reproduciendo. Con él se
// sigue cobrando el minuto sin tener que volver a escribir en el chat.
//
// No da puntos por sí mismo: solo dice «sigo aquí». Hace falta que haya directo
// y haber escrito al menos un mensaje en el chat de este directo; los puntos los
// paga el minuto de economía, una vez por minuto como mucho.
//
// Respuesta: { live, active, counted }. Con `active: false` la extensión avisa
// de que hay que escribir un mensaje para activar los puntos.
export async function POST(request: NextRequest) {
  const auth = await requireExtensionUser(request);
  if (!auth.ok) return auth.response;
  // Uno por minuto es lo normal: más de cuatro es un cliente que no es la extensión.
  if (!memoryRateLimit(`heartbeat:${auth.user.id}`, { max: 4, windowSeconds: 60 })) {
    return extensionError("RATE_LIMITED", 429);
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return extensionError("INVALID_REQUEST_BODY", 400);

  try {
    const result = await registerHeartbeat(auth.user.id, parsed.data.platform);
    // Sin la migración 0054 no hay latidos: la extensión sigue como antes.
    return extensionOk(result ?? { live: false, active: false, counted: false, unavailable: true });
  } catch (error) {
    console.error("Extension: error registering heartbeat:", error);
    return extensionError("INTERNAL_SERVER_ERROR", 500);
  }
}
