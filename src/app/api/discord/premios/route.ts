import { NextRequest } from "next/server";

import { botError, botOk, refuseBotRequest } from "@/app/utils/discord/bot";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const one = (value: Row | Row[] | null | undefined): Row | undefined => (Array.isArray(value) ? value[0] : value ?? undefined);
const cursor = (raw: string | null) => (raw !== null && /^\d{1,12}$/.test(raw) ? Number(raw) : null);
const LIMIT = 20;

// GET /api/discord/premios?pedido=ID&sorteo=EPOCH  (cabecera x-bot-key)
// → { premios: [{ tipo: "puja"|"sorteo", id, premio, imagen, usuario, discordId, puntos, vip, revision }], pedido, sorteo }
// Pujas ganadas (pedidos con `bid_round`) con id > `pedido` y sorteos de la web
// sorteados después de `sorteo` (epoch de `drawn_at`). Sin cursores (el bot
// acaba de arrancar): lista vacía y los cursores actuales, para no repetir nada.
export async function GET(request: NextRequest) {
  const refused = refuseBotRequest(request);
  if (refused) return refused;

  const sinceOrder = cursor(request.nextUrl.searchParams.get("pedido"));
  const sinceDraw = cursor(request.nextUrl.searchParams.get("sorteo"));
  const supabase = getSupabaseAdmin();

  try {
    if (sinceOrder === null || sinceDraw === null) {
      const { data, error } = await supabase.from("orders").select("id").order("id", { ascending: false }).limit(1);
      if (error) throw error;
      return botOk({ premios: [], pedido: Number(data?.[0]?.id ?? 0), sorteo: Math.floor(Date.now() / 1000) });
    }

    const [orders, draws] = await Promise.all([
      supabase
        .from("orders")
        .select(
          "id, total, currency, needs_review, reviewed_at, user:users!orders_user_id_fkey(username, discord_id), product:products!orders_product_id_fkey(name, image)"
        )
        .gt("id", sinceOrder)
        .not("bid_round", "is", null)
        .order("id", { ascending: true })
        .limit(LIMIT),
      supabase
        .from("giveaways")
        .select("id, title, image, drawn_at, winner_user:users!giveaways_winner_users_id_fk(username, discord_id)")
        .gt("drawn_at", sinceDraw)
        .not("winner", "is", null)
        .order("drawn_at", { ascending: true })
        .limit(LIMIT),
    ]);
    if (orders.error) throw orders.error;
    if (draws.error) throw draws.error;

    const premios: Row[] = [];
    for (const o of (orders.data ?? []) as Row[]) {
      const user = one(o.user);
      const product = one(o.product);
      premios.push({
        tipo: "puja",
        id: o.id,
        premio: product?.name ?? "",
        imagen: product?.image ?? null,
        usuario: user?.username ?? "",
        discordId: user?.discord_id ?? null,
        puntos: o.total ?? 0,
        vip: o.currency === "vip",
        revision: Boolean(o.needs_review) && !o.reviewed_at,
      });
    }
    for (const g of (draws.data ?? []) as Row[]) {
      const user = one(g.winner_user);
      premios.push({
        tipo: "sorteo",
        id: g.id,
        premio: g.title ?? "",
        imagen: g.image ?? null,
        usuario: user?.username ?? "",
        discordId: user?.discord_id ?? null,
        puntos: 0,
        vip: false,
        revision: false,
      });
    }

    const lastOrder = (orders.data ?? []).at(-1) as Row | undefined;
    const lastDraw = (draws.data ?? []).at(-1) as Row | undefined;
    return botOk({
      premios,
      pedido: lastOrder ? Number(lastOrder.id) : sinceOrder,
      sorteo: lastDraw ? Number(lastDraw.drawn_at) : sinceDraw,
    });
  } catch (error) {
    console.error("Discord bot: error reading prizes:", error);
    return botError("ERROR", "error interno", 500);
  }
}
