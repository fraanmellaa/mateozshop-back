import { derivedSecret } from "@/lib/env";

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
 * Secreto que Telegram manda en la cabecera del webhook. TELEGRAM_PREMIOS_SECRET
 * si está puesto; si no, uno derivado de JWT_SECRET (así no hay que configurarlo).
 */
export function secretoWebhookPremios(): string | null {
  if (process.env.TELEGRAM_PREMIOS_SECRET) return process.env.TELEGRAM_PREMIOS_SECRET;
  try {
    return derivedSecret("telegram-premios-webhook");
  } catch {
    return null;
  }
}

/**
 * Registra el webhook del bot en Telegram si aún no apunta a este panel. Lo
 * llama el cron cada minuto: si Telegram falla, se reintenta solo.
 */
export async function asegurarWebhookPremios(): Promise<{ registrado: boolean; error?: string }> {
  const token = process.env.TELEGRAM_PREMIOS_TOKEN;
  const secreto = secretoWebhookPremios();
  if (!token || !secreto) return { registrado: false, error: "SIN_CONFIGURAR" };

  const url = `${panelUrl()}/api/webhooks/telegram-premios`;
  const api = `https://api.telegram.org/bot${token}`;
  try {
    const info = await fetch(`${api}/getWebhookInfo`).then((r) => r.json());
    // Si ya apunta aquí y no da 401 (secreto distinto), no hay nada que hacer.
    const errorPrevio = String(info?.result?.last_error_message ?? "");
    if (info?.result?.url === url && !/401|unauthorized/i.test(errorPrevio)) return { registrado: true };

    const res = await fetch(`${api}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, secret_token: secreto, allowed_updates: ["message"] }),
    }).then((r) => r.json());
    if (res?.ok) return { registrado: true };
    return { registrado: false, error: String(res?.description ?? "setWebhook falló") };
  } catch (error) {
    return { registrado: false, error: String(error) };
  }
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
