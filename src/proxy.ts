import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { ADMIN_COOKIE, verifyAdminToken, verifyPanelToken } from "@/app/utils/auth";
import { safeEqual } from "@/lib/env";

// Rutas de API que no pasan por el bearer global: son públicas o cada handler
// verifica su propia credencial (JWT de extensión, CRON_SECRET, secreto de tarea).
// /api/overlay/rotativo y /api/overlay/casinos: datos públicos de los overlays del directo.
const PUBLIC_API_PATHS = ["/api/auth/login", "/api/auth/logout", "/api/kick/live", "/api/overlay/rotativo", "/api/overlay/casinos"];
// Los webhooks (Kick, Twitch, Telegram) los firma la plataforma de origen: cada
// handler verifica esa firma o secreto.
// El Stream Deck y los overlays de OBS llevan su propia clave en la URL.
const SELF_AUTH_API_PREFIXES = [
  "/api/cron/",
  "/api/discord/",
  "/api/extension/",
  "/api/overlay/",
  "/api/streamdeck",
  "/api/tasks/",
  "/api/webhooks/",
];

// Overlays de OBS (public/overlay/): páginas sueltas sin datos dentro. Lo que
// enseñan lo piden a /api/overlay/… con su clave, así que se sirven sin sesión.
const PUBLIC_PAGE_PREFIXES = ["/overlay/"];

// Panel del directo: lo único a lo que entra un mod (además del admin). Aquí se
// mira el token; que el mod siga activo lo comprueba cada handler y la página
// contra la base de datos (utils/panel/session).
const DIRECTO_API_PREFIX = "/api/directo/";
const DIRECTO_PAGE = "/directo";
const isDirectoPage = (pathname: string) => pathname === DIRECTO_PAGE || pathname.startsWith(`${DIRECTO_PAGE}/`);

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** true si la petición no trae `Origin` o es el del propio panel. */
function sameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (request.headers.get("host") ?? request.nextUrl.host);
  } catch {
    return false;
  }
}

function unauthorized() {
  return NextResponse.json(
    { success: false, error: "UNAUTHORIZED" },
    { status: 401 }
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    if (
      PUBLIC_API_PATHS.includes(pathname) ||
      SELF_AUTH_API_PREFIXES.some((prefix) => pathname.startsWith(prefix))
    ) {
      const response = NextResponse.next();
      // La extensión: CORS también en las respuestas de error, para que el
      // navegador no las convierta en «no se pudo conectar».
      if (pathname.startsWith("/api/extension/")) {
        response.headers.set("Access-Control-Allow-Origin", "*");
        response.headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
        response.headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      }
      return response;
    }

    const panelApi = pathname.startsWith(DIRECTO_API_PREFIX);
    if (pathname.startsWith("/api/admin/") || panelApi) {
      // CSRF: lo que cambia algo en el panel tiene que salir del propio panel.
      // El navegador manda `Origin` en todo POST/PUT/DELETE; si viene de otra
      // web (aunque sea del mismo dominio), se rechaza. Sin `Origin` (scripts,
      // herramientas) sigue haciendo falta la sesión.
      if (!SAFE_METHODS.has(request.method) && !sameOrigin(request)) {
        return NextResponse.json({ success: false, error: "FORBIDDEN_ORIGIN" }, { status: 403 });
      }
      // /api/admin: solo el admin. /api/directo: el admin o un mod.
      const token = request.cookies.get(ADMIN_COOKIE)?.value;
      const allowed = panelApi ? await verifyPanelToken(token) : await verifyAdminToken(token);
      return allowed ? NextResponse.next() : unauthorized();
    }

    // Resto de la API (la consume el front): bearer compartido. Sin la
    // variable configurada no entra nadie.
    const bearer = process.env.API_BEARER_TOKEN;
    if (!bearer) {
      console.error("API_BEARER_TOKEN is not configured: API request refused");
      return NextResponse.json(
        { success: false, error: "SERVER_MISCONFIGURED" },
        { status: 500 }
      );
    }

    return safeEqual(request.headers.get("authorization"), `Bearer ${bearer}`)
      ? NextResponse.next()
      : unauthorized();
  }

  if (
    pathname === "/login" ||
    pathname === "/robots.txt" ||
    PUBLIC_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return NextResponse.next();
  }

  // Cualquier otra página es del panel: solo el admin, salvo /directo, a la que
  // también entra un mod. Un mod que va a otra página acaba en /directo.
  const token = request.cookies.get(ADMIN_COOKIE)?.value;
  const user = await verifyPanelToken(token);
  if (user?.role === "admin") return NextResponse.next();
  if (user?.role === "mod") {
    return isDirectoPage(pathname) ? NextResponse.next() : NextResponse.redirect(new URL(DIRECTO_PAGE, request.url));
  }

  const response = NextResponse.redirect(new URL("/login", request.url));
  if (token) response.cookies.delete(ADMIN_COOKIE);
  return response;
}

export const config = {
  // Todo salvo los estáticos de Next. Una página nueva queda protegida sin
  // tener que añadirla aquí. /_next/image NO se excluye a propósito: el
  // optimizador de imágenes solo responde con sesión de admin.
  matcher: ["/((?!_next/static|favicon.ico).*)"],
};
