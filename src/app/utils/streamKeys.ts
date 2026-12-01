import { NextRequest, NextResponse } from "next/server";

import { RATE_RULES, directIp, memoryRateLimit } from "@/app/utils/rateLimit";
import { safeEqual } from "@/lib/env";

// Claves del directo: la del Stream Deck (reparte puntos) y la de los overlays
// de OBS (solo lee). Van en la URL (`?key=`) porque ni el Stream Deck ni OBS
// saben mandar cabeceras; por eso son largas, distintas entre sí y esas URLs no
// se enseñan nunca en pantalla.
export type StreamKeyName = "STREAMDECK_KEY" | "OVERLAY_KEY";

const MIN_KEY_LENGTH = 16;

/** true si `given` es la clave de esa variable de entorno. Sin la variable (o demasiado corta) no entra nadie. */
export function streamKeyMatches(given: string | null, envName: StreamKeyName): boolean {
  const expected = process.env[envName]?.trim() ?? "";
  return expected.length >= MIN_KEY_LENGTH && safeEqual(given, expected);
}

export const noStore = { "Cache-Control": "no-store" };

/**
 * Puerta común de las rutas del directo: freno por IP y clave. Devuelve la
 * respuesta de rechazo (429 o 401) o null si la petición puede seguir.
 */
export function refuseStreamRequest(request: NextRequest, envName: StreamKeyName): NextResponse | null {
  const rule = envName === "STREAMDECK_KEY" ? RATE_RULES.streamDeck : RATE_RULES.overlay;
  if (!memoryRateLimit(`${envName}:${directIp(request.headers)}`, rule)) {
    return NextResponse.json({ ok: false, motivo: "demasiadas peticiones" }, { status: 429, headers: noStore });
  }
  if (!streamKeyMatches(request.nextUrl.searchParams.get("key"), envName)) {
    return NextResponse.json({ ok: false, motivo: "clave incorrecta" }, { status: 401, headers: noStore });
  }
  return null;
}
