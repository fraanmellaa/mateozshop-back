/**
 * Bot de Telegram que avisa de los premios canjeados para entregarlos desde el
 * panel. Sin TELEGRAM_PREMIOS_TOKEN o TELEGRAM_PREMIOS_CHAT_ID no envía nada.
 */

export type PedidoAviso = {
  id: number;
  producto: string;
  usuario: string;
  total: number;
  vip: boolean;
  needsReview: boolean;
};

export function escaparHtml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Dirección del panel (este back), sin barra final. */
export function panelUrl(): string {
  return (process.env.BACKEND_BASE_URL || "https://panel.mateoz.com").replace(/\/+$/, "");
}

/** Mensaje de un premio nuevo. El texto ya va escapado para parse_mode HTML. */
export function mensajePremio(pedido: PedidoAviso, panel = panelUrl()): string {
  const coste = `${pedido.total} ${pedido.vip ? "puntos VIP" : "puntos"}`;
  const lineas = [
    `🎁 <b>Premio canjeado #${pedido.id}</b>`,
    escaparHtml(pedido.producto || "(sin producto)"),
    `👤 ${escaparHtml(pedido.usuario || "(sin usuario)")}`,
    `💰 ${coste}`,
  ];
  if (pedido.needsReview) lineas.push("⚠️ Pendiente de revisión");
  lineas.push(`${panel}/orders/${pedido.id}`);
  return lineas.join("\n");
}

/**
 * Envía un mensaje (HTML ya escapado) al chat de premios o al indicado.
 * Devuelve true solo si Telegram lo aceptó.
 */
export async function enviarTelegramPremios(texto: string, chatId?: string | number): Promise<boolean> {
  const token = process.env.TELEGRAM_PREMIOS_TOKEN;
  const destino = chatId ?? process.env.TELEGRAM_PREMIOS_CHAT_ID;
  if (!token || !destino) return false;

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: destino,
        text: texto,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      console.error(`Telegram premios: sendMessage ${res.status}`);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Telegram premios: error enviando", error);
    return false;
  }
}
