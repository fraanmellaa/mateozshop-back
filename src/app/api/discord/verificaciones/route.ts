import { NextRequest } from "next/server";

import { botError, botOk, refuseBotRequest } from "@/app/utils/discord/bot";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// GET /api/discord/verificaciones?desde=ID  (cabecera x-bot-key)
// → { verificaciones: [{ id, discordId, rol, estado, motivo, otras }], ultimo }
// Intentos de verificación nuevos (migración 0070). Sin `desde`: lista vacía y el último id.
export async function GET(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const raw = request.nextUrl.searchParams.get("desde");
  const since = raw !== null && /^\d{1,15}$/.test(raw) ? Number(raw) : null;
  const supabase = getSupabaseAdmin();

  try {
    if (since === null) {
      const { data, error } = await supabase.from("discord_verifications").select("id").order("id", { ascending: false }).limit(1);
      if (error) throw error;
      return botOk({ verificaciones: [], ultimo: Number(data?.[0]?.id ?? 0) });
    }
    const { data, error } = await supabase
      .from("discord_verifications")
      .select("id, discord_id, role_id, estado, motivo, otras_cuentas")
      .gt("id", since)
      .order("id", { ascending: true })
      .limit(50);
    if (error) throw error;
    const verificaciones = (data ?? []).map((r) => ({
      id: Number(r.id),
      discordId: String(r.discord_id),
      rol: String(r.role_id),
      estado: r.estado,
      motivo: r.motivo,
      otras: r.otras_cuentas ?? [],
    }));
    return botOk({ verificaciones, ultimo: verificaciones.length ? verificaciones[verificaciones.length - 1].id : since });
  } catch (error) {
    console.error("Discord bot: error reading verifications:", error);
    return botError("ERROR", "error interno", 500);
  }
}
