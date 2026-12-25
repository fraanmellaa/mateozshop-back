import { NextRequest, NextResponse } from "next/server";

import { readVerifyToken, recordVerification } from "@/app/utils/discord/verificacion";
import { directIp, memoryRateLimit } from "@/app/utils/rateLimit";

export const dynamic = "force-dynamic";

// GET|POST /api/discord/verificar?t=TOKEN → comprueba VPN / IP repetida, apunta y enseña el resultado.
// El token lo firma el bot de Discord con DISCORD_BOT_KEY y caduca a los 15 minutos.

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} · MateoZ</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090c13;color:#e8eaf0;font:16px/1.5 system-ui,sans-serif}main{max-width:420px;padding:32px;border-radius:16px;background:#121722;border-left:4px solid #f59e0b}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 16px;color:#aab1c2}button{width:100%;padding:12px;border:0;border-radius:10px;background:#f59e0b;color:#111;font-weight:700;font-size:16px;cursor:pointer}small{color:#7c8497}</style></head>
<body><main>${body}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } }
  );

const caducado = () =>
  page("Enlace caducado", `<h1>Enlace caducado</h1><p>Vuelve a Discord y pulsa otra vez «Verificarme».</p>`, 400);

// Bots que abren el enlace para hacer la vista previa (Discord, Telegram, WhatsApp...).
// Si llegan aquí no verifican: se apuntaría su IP como si fuera la del usuario.
const PREVIEW_BOT = /discordbot|facebookexternalhit|facebot|twitterbot|slackbot|telegrambot|whatsapp|linkedinbot|skypeuripreview|embedly|googlebot|bingbot|redditbot|applebot|iframely|bot\b|crawler|spider/i;

function isPreviewBot(userAgent: string | null): boolean {
  return PREVIEW_BOT.test(userAgent ?? "");
}

const previewPage = () =>
  page("Verificación", `<h1>Verificación de MateoZ</h1><p>Abre este enlace desde Discord para verificarte.</p>`);

export async function GET(request: NextRequest) {
  if (isPreviewBot(request.headers.get("user-agent"))) return previewPage();
  return verificar(request);
}

// Sin esto, Next responde a HEAD con el GET y una comprobación de enlace verificaría.
export async function HEAD() {
  return new NextResponse(null, { status: 200, headers: { "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

export async function POST(request: NextRequest) {
  return verificar(request);
}

// Un solo clic: abrir el enlace desde Discord ya verifica (POST solo para «Reintentar»).
async function verificar(request: NextRequest) {
  const token = readVerifyToken(request.nextUrl.searchParams.get("t"));
  if (!token) return caducado();

  const ip = directIp(request.headers);
  if (!memoryRateLimit(`discord-verify:${ip}`, { max: 10, windowSeconds: 600 })) {
    return page("Espera", `<h1>Demasiados intentos</h1><p>Espera unos minutos y vuelve a probar.</p>`, 429);
  }

  try {
    const r = await recordVerification(token, ip);
    if (r.estado === "ok") return page("Verificado", `<h1>✅ Verificado</h1><p>Ya puedes volver a Discord: en unos segundos tendrás acceso al resto de canales.</p><p><small>Para evitar multicuentas comprobamos tu IP con proxycheck.io (VPN) y guardamos solo un hash de la IP, no la IP, durante 180 días. Más info en mateoz.com/privacidad.</small></p>`);
    if (r.estado === "rechazada")
      return page("VPN", `<h1>Quita la VPN</h1><p>No se puede verificar con VPN o proxy. Desactívala y vuelve a pulsar el botón de esta página.</p><form method="post"><button type="submit">Reintentar</button></form>`, 403);
    return page("En revisión", `<h1>En revisión</h1><p>Un moderador revisará tu verificación en breve. No hace falta que hagas nada más.</p>`);
  } catch (error) {
    console.error("Discord verify: error:", error);
    return page("Error", `<h1>Algo ha fallado</h1><p>Prueba otra vez en un minuto.</p>`, 500);
  }
}
