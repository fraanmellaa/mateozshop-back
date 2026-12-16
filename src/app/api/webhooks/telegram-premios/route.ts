import { NextRequest, NextResponse } from "next/server";

import { safeEqual } from "@/lib/env";
import { enviarTelegramPremios, secretoWebhookPremios } from "@/lib/telegram/premios";
import { textoPendientes } from "@/app/utils/orders/telegram";
import { textoVerificacionesPendientes } from "@/app/utils/verification/telegram";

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
 * mensajes privados del chat TELEGRAM_PREMIOS_CHAT_ID. Lo ignorado devuelve 200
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
    message?: { text?: unknown; chat?: { id?: unknown; type?: unknown } };
  } | null;
  const message = update?.message;
  if (!message || message.chat?.type !== "private") return ok();

  const chatId = String(message.chat?.id ?? "");
  if (!chatId) return ok();

  const configurado = process.env.TELEGRAM_PREMIOS_CHAT_ID?.trim();
  if (!configurado) {
    // Aún sin configurar: solo dice el chat id para ponerlo en TELEGRAM_PREMIOS_CHAT_ID.
    await enviarTelegramPremios(`Tu chat id es ${chatId}`, chatId);
    return ok();
  }
  if (chatId !== configurado) return ok();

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
