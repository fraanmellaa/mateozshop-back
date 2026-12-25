import { NextRequest, NextResponse } from "next/server";

import { safeEqual } from "@/lib/env";
import { chatsPremios, enviarTelegramPremios, escaparHtml, secretoWebhookPremios } from "@/lib/telegram/premios";
import { textoPendientes } from "@/app/utils/orders/telegram";
import { textoVerificacionesPendientes } from "@/app/utils/verification/telegram";
import { rateLimit } from "@/app/utils/rateLimit";

const ok = () => NextResponse.json({ ok: true });

const AYUDA = [
  "🔔 <b>MateoZ Shop · Avisos</b>",
  "Te aviso al momento de cada premio canjeado y de cada verificación nueva.",
  "",
  "/pendientes — premios por entregar y verificaciones por revisar",
  "/ayuda — este mensaje",
].join("\n");

/**
 * Webhook del bot de premios. Solo acepta el secret_token de setWebhook y solo
 * mensajes privados de los chats de TELEGRAM_PREMIOS_CHAT_ID. Lo ignorado devuelve 200
 * para que Telegram no reintente.
 */
export async function POST(request: NextRequest) {
  const secret = secretoWebhookPremios();
  if (!secret || !process.env.TELEGRAM_PREMIOS_TOKEN) {
    console.error("TELEGRAM_PREMIOS_TOKEN / secret not configured: webhook refused");
    return NextResponse.json({ success: false, error: "WEBHOOK_NOT_CONFIGURED" }, { status: 500 });
  }
  if (!safeEqual(request.headers.get("x-telegram-bot-api-secret-token"), secret)) {
    return NextResponse.json({ success: false, error: "UNAUTHORIZED" }, { status: 401 });
  }

  const update = (await request.json().catch(() => null)) as {
    message?: {
      text?: unknown;
      chat?: { id?: unknown; type?: unknown; first_name?: unknown; last_name?: unknown; username?: unknown };
    };
  } | null;
  const message = update?.message;
  if (!message || message.chat?.type !== "private") return ok();

  const chatId = String(message.chat?.id ?? "");
  if (!chatId) return ok();

  const autorizados = chatsPremios();
  if (autorizados.length === 0) {
    // Aún sin configurar: solo dice el chat id para ponerlo en TELEGRAM_PREMIOS_CHAT_ID.
    await enviarTelegramPremios(`Tu chat id es ${chatId}`, chatId);
    return ok();
  }
  if (!autorizados.includes(chatId)) {
    // A un desconocido no se le contesta; a los de la lista se les dice quién es
    // y su chat id, por si hay que añadirlo. Una vez por chat y hora: si no,
    // cualquiera que encuentre el bot puede inundar de avisos a los admins.
    if (!(await rateLimit(`tg-premios-desconocido:${chatId.slice(0, 32)}`, { max: 1, windowSeconds: 3600 }))) {
      return ok();
    }
    const chat = message.chat ?? {};
    const nombre = [chat.first_name, chat.last_name].filter((v) => typeof v === "string").join(" ");
    const usuario = typeof chat.username === "string" ? ` (@${chat.username})` : "";
    console.log(`Telegram premios: mensaje de un chat no autorizado ${chatId} ${nombre}${usuario}`);
    await enviarTelegramPremios(
      `👋 ${escaparHtml(nombre || "Alguien")}${escaparHtml(usuario)} ha escrito al bot.\nChat id: <code>${chatId}</code>\nPara que reciba los avisos, añádelo a TELEGRAM_PREMIOS_CHAT_ID separado por una coma.`
    );
    return ok();
  }

  const text = typeof message.text === "string" ? message.text.trim() : "";
  // "/pendientes@NombreBot" también vale.
  const comando = text.split(/\s+/)[0].split("@")[0].toLowerCase();

  try {
    if (comando === "/pendientes") {
      const [premios, verificaciones] = await Promise.all([textoPendientes(), textoVerificacionesPendientes()]);
      await enviarTelegramPremios(`${premios}\n\n${verificaciones}`, chatId);
    } else if (comando === "/start" || comando === "/ayuda" || comando === "/help") {
      await enviarTelegramPremios(AYUDA, chatId);
    }
  } catch (error) {
    console.error("Telegram premios: error en el comando", error);
    await enviarTelegramPremios("❌ No he podido leer los pedidos. Prueba en un rato.", chatId);
  }
  return ok();
}
