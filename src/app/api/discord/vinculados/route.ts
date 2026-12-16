import { NextRequest } from "next/server";

import { botError, botOk, refuseBotRequest } from "@/app/utils/discord/bot";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const LIMIT = 1000;

// GET /api/discord/vinculados?desde=ID  (cabecera x-bot-key)
// → { ids: ["discordId", …], ultimo }
// Ids de Discord de las cuentas de la tienda (no baneadas ni borradas) con id de
// usuario > `desde`, en tandas de 1.000. El bot les da el rol «Shop».
export async function GET(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const raw = request.nextUrl.searchParams.get("desde");
  const since = raw !== null && /^\d{1,12}$/.test(raw) ? Number(raw) : 0;

  try {
    const { data, error } = await getSupabaseAdmin()
      .from("users")
      .select("id, discord_id, is_banned, deleted_at")
      .gt("id", since)
      .order("id", { ascending: true })
      .limit(LIMIT);
    if (error) throw error;

    const rows = data ?? [];
    const ids = rows
      .filter((u) => !u.is_banned && !u.deleted_at && /^\d{5,25}$/.test(String(u.discord_id ?? "")))
      .map((u) => String(u.discord_id));
    return botOk({ ids, ultimo: rows.length ? Number(rows[rows.length - 1].id) : since });
  } catch (error) {
    console.error("Discord bot: error reading linked accounts:", error);
    return botError("ERROR", "error interno", 500);
  }
}
