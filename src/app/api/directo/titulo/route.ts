import { NextRequest, NextResponse } from "next/server";

import { getStreamTitles, setStreamTitles } from "@/app/utils/live/title";
import { logPanelAction } from "@/app/utils/panel/actions";
import { noStore, unauthorized } from "@/app/utils/panel/directo";
import { tituloDirectoSchema } from "@/app/utils/panel/schemas";
import { getPanelUser } from "@/app/utils/panel/session";
import { memoryRateLimit } from "@/app/utils/rateLimit";

export const dynamic = "force-dynamic";

const fail = (error: string, status: number) => NextResponse.json({ success: false, error }, { status, headers: noStore });
// El título del directo solo lo cambia el admin (MateoZ): los mods solo llevan las predicciones.
const soloAdmin = () => fail("El título solo lo cambia MateoZ.", 403);
const internalError = (context: string, error: unknown) => {
  console.error(context, error);
  return fail("Error interno del servidor", 500);
};

/** Título y categoría que tiene ahora el directo en cada plataforma (y si hay permiso para cambiarlo). */
export async function GET(request: NextRequest) {
  const user = await getPanelUser(request);
  if (!user) return unauthorized();
  if (user.role !== "admin") return soloAdmin();
  try {
    return NextResponse.json({ success: true, plataformas: await getStreamTitles() }, { headers: noStore });
  } catch (error) {
    return internalError("Error loading stream titles:", error);
  }
}

/**
 * Cambia el título (y la categoría, si se elige) en Twitch y Kick a la vez.
 * Responde 200 aunque falle una de las dos: el resultado de cada una va aparte.
 */
export async function POST(request: NextRequest) {
  const user = await getPanelUser(request);
  if (!user) return unauthorized();
  if (user.role !== "admin") return soloAdmin();
  if (!memoryRateLimit(`directo-titulo:${user.username}`, { max: 1, windowSeconds: 3 })) {
    return fail("Vas muy rápido: espera un par de segundos.", 429);
  }
  const parsed = tituloDirectoSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail(parsed.error.issues[0]?.message || "Datos no válidos", 400);

  const { titulo, categoria } = parsed.data;
  try {
    const resultados = await setStreamTitles(titulo, categoria ?? null);
    await logPanelAction(user, "titulo", {
      titulo,
      categoria: categoria ?? null,
      twitch: resultados.twitch.ok,
      kick: resultados.kick.ok,
    });
    return NextResponse.json({ success: true, resultados }, { headers: noStore });
  } catch (error) {
    return internalError("Error setting stream titles:", error);
  }
}
