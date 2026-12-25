import { derivedSecret } from "@/lib/env";

/**
 * Bot de Telegram que avisa de los premios canjeados (para entregarlos desde el
 * panel) y de las verificaciones nuevas. Sin TELEGRAM_PREMIOS_TOKEN o
 * TELEGRAM_PREMIOS_CHAT_ID (uno o varios, separados por comas) no envía nada.
 */

/** Ninguna llamada a Telegram espera más de esto. */
const TELEGRAM_TIMEOUT_MS = 10_000;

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

export type VerificacionAviso = {
  id: number;
  usuario: string;
  casino: string;
  usuarioCasino: string;
};

/** Mensaje de una verificación nueva, escapado para parse_mode HTML. */
export function mensajeVerificacion(v: VerificacionAviso, panel = panelUrl()): string {
  return [
    `🛡️ <b>Verificación nueva #${v.id}</b>`,
    `👤 ${escaparHtml(v.usuario || "(sin usuario)")}`,
    `🎰 ${escaparHtml(v.casino || "(sin casino)")} · ${escaparHtml(v.usuarioCasino || "-")}`,
    `${panel}/verifications`,
  ].join("\n");
}

/** Perfil del bot: se aplica solo desde el cron cuando cambia. */
export const PERFIL_BOT = {
  name: "MateoZ Shop · Avisos",
  shortDescription: "Avisos privados de la MateoZ Shop: premios y verificaciones.",
  description:
    "Bot privado de MateoZ Shop. Avisa al momento de cada premio canjeado y de cada verificación nueva para revisarla en el panel. Solo responde a MateoZ.",
  commands: [
    { command: "pendientes", description: "Premios por entregar y verificaciones por revisar" },
    { command: "ayuda", description: "Ver comandos" },
  ],
};

/**
 * Pone nombre, descripciones y comandos del bot si no coinciden con PERFIL_BOT.
 * Solo pregunta la descripción corta: si ya está, el resto también.
 */
export async function asegurarPerfilBot(): Promise<boolean> {
  const token = process.env.TELEGRAM_PREMIOS_TOKEN;
  if (!token) return false;
  const api = `https://api.telegram.org/bot${token}`;
  const post = (metodo: string, body: unknown) =>
    fetch(`${api}/${metodo}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    }).then((r) => r.json());

  try {
    const actual = await post("getMyShortDescription", {});
    if (actual?.result?.short_description === PERFIL_BOT.shortDescription) return true;

    const resultados = await Promise.all([
      post("setMyName", { name: PERFIL_BOT.name }),
      post("setMyDescription", { description: PERFIL_BOT.description }),
      post("setMyCommands", { commands: PERFIL_BOT.commands }),
    ]);
    // La corta al final: marca que lo demás ya está puesto.
    if (!resultados.every((r) => r?.ok)) return false;
    const corta = await post("setMyShortDescription", { short_description: PERFIL_BOT.shortDescription });
    return Boolean(corta?.ok);
  } catch {
    return false;
  }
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
    const info = await fetch(`${api}/getWebhookInfo`, { signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS) }).then((r) => r.json());
    // Si ya apunta aquí y no da 401 (secreto distinto), no hay nada que hacer.
    const errorPrevio = String(info?.result?.last_error_message ?? "");
    if (info?.result?.url === url && !/401|unauthorized/i.test(errorPrevio)) return { registrado: true };

    const res = await fetch(`${api}/setWebhook`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, secret_token: secreto, allowed_updates: ["message"] }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    }).then((r) => r.json());
    if (res?.ok) return { registrado: true };
    return { registrado: false, error: String(res?.description ?? "setWebhook falló") };
  } catch (error) {
    return { registrado: false, error: String(error) };
  }
}

/** Chats que reciben los avisos: TELEGRAM_PREMIOS_CHAT_ID, separados por comas. */
export function chatsPremios(): string[] {
  return (process.env.TELEGRAM_PREMIOS_CHAT_ID ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

async function enviarA(token: string, chatId: string | number, texto: string): Promise<boolean> {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: texto,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
      // Sin respuesta de Telegram, el cron no se queda colgado: cuenta como fallo y se reintenta.
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    });
    if (!res.ok) {
      console.error(`Telegram premios: sendMessage ${res.status} (chat ${chatId})`);
      return false;
    }
    return true;
  } catch (error) {
    console.error("Telegram premios: error enviando", error);
    return false;
  }
}

/**
 * Envía un mensaje (HTML ya escapado) al chat indicado o, sin él, a todos los
 * de TELEGRAM_PREMIOS_CHAT_ID. Devuelve true si llegó al menos a uno.
 */
export async function enviarTelegramPremios(texto: string, chatId?: string | number): Promise<boolean> {
  const token = process.env.TELEGRAM_PREMIOS_TOKEN;
  const destinos = chatId !== undefined ? [chatId] : chatsPremios();
  if (!token || destinos.length === 0) return false;

  const resultados = await Promise.all(destinos.map((id) => enviarA(token, id, texto)));
  return resultados.some(Boolean);
}
