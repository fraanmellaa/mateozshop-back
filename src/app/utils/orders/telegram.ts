import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { enviarTelegramPremios, escaparHtml, mensajePremio, PedidoAviso } from "@/lib/telegram/premios";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

const one = (value: Row | Row[] | null | undefined): Row | undefined =>
  Array.isArray(value) ? value[0] : value ?? undefined;

const SELECT_PEDIDO = `
  id,
  total,
  currency,
  needs_review,
  reviewed_at,
  user:users!orders_user_id_fkey(username),
  product:products!orders_product_id_fkey(name)
`;

const aPedido = (order: Row): PedidoAviso => ({
  id: order.id,
  producto: one(order.product)?.name ?? "",
  usuario: one(order.user)?.username ?? "",
  total: order.total ?? 0,
  vip: order.currency === "vip",
  // Igual que el panel: espera revisión mientras no tenga reviewed_at.
  needsReview: Boolean(order.needs_review) && (order.reviewed_at === null || order.reviewed_at === undefined),
});

/** La migración 0067 aún no está aplicada. */
const faltaColumna = (error: { code?: string; message?: string }) =>
  error.code === "42703" || /telegram_avisado/.test(error.message ?? "");

/**
 * Avisa por Telegram de hasta `limite` pedidos nuevos. Solo marca como avisado
 * lo que se envió bien; sin token/chat no envía ni marca nada.
 */
export async function avisarPremiosNuevos(limite = 20) {
  if (!process.env.TELEGRAM_PREMIOS_TOKEN || !process.env.TELEGRAM_PREMIOS_CHAT_ID) {
    return { configurado: false, enviados: 0, fallidos: 0 };
  }

  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("orders")
    .select(SELECT_PEDIDO)
    .eq("telegram_avisado", false)
    .order("id", { ascending: true })
    .limit(limite);

  if (error) {
    if (faltaColumna(error)) return { configurado: true, sinMigracion: true, enviados: 0, fallidos: 0 };
    throw error;
  }

  let enviados = 0;
  let fallidos = 0;
  for (const order of (data ?? []) as Row[]) {
    const ok = await enviarTelegramPremios(mensajePremio(aPedido(order)));
    if (!ok) {
      // Paramos: si Telegram falla, el resto también fallaría. Se reintenta al minuto.
      fallidos++;
      break;
    }
    const { error: updateError } = await supabase
      .from("orders")
      .update({ telegram_avisado: true })
      .eq("id", order.id);
    if (updateError) throw updateError;
    enviados++;
  }

  return { configurado: true, enviados, fallidos };
}

/** Texto de /pendientes: pedidos con status 0, los más antiguos primero. */
export async function textoPendientes(maximo = 30): Promise<string> {
  const { data, error, count } = await getSupabaseAdmin()
    .from("orders")
    .select(SELECT_PEDIDO, { count: "exact" })
    .eq("status", 0)
    .order("id", { ascending: true })
    .limit(maximo);
  if (error) throw error;

  const pedidos = ((data ?? []) as Row[]).map(aPedido);
  const total = count ?? pedidos.length;
  if (total === 0) return "✅ No hay premios pendientes de entregar.";

  const lineas = pedidos.map(
    (p) =>
      `#${p.id} · ${escaparHtml(p.producto || "(sin producto)")} · ${escaparHtml(p.usuario || "(sin usuario)")}${p.needsReview ? " ⚠️" : ""}`
  );
  const resto = total > pedidos.length ? [`… y ${total - pedidos.length} más`] : [];
  return [`📦 <b>${total} pendiente${total === 1 ? "" : "s"} de entregar</b>`, ...lineas, ...resto].join("\n");
}
