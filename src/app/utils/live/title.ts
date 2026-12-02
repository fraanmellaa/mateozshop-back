import { HELIX } from "@/app/utils/twitch/helix";
import { TITULO_DIRECTO_MAX } from "@/app/utils/panel/schemas";
import { requireEnv } from "@/lib/env";

import { KICK_API, type StreamerPlatform, TITLE_SCOPES, getStreamerAccess } from "./connections";

/**
 * Título y categoría del directo en Twitch y Kick (panel `/directo`). Se usa
 * la conexión del canal (Conexiones), no la del bot. Las dos plataformas van
 * en paralelo y cada una da su resultado por separado, para que si falla una
 * se vea cuál. Nada de esto lanza.
 */


export const STREAM_PLATFORMS: readonly StreamerPlatform[] = ["twitch", "kick"];

const NAMES: Record<StreamerPlatform, string> = { kick: "Kick", twitch: "Twitch" };

export type PlatformTitle = {
  conectado: boolean;
  /** Tiene el permiso para cambiar el título (si no, hay que volver a conectarla). */
  permiso: boolean;
  titulo: string | null;
  categoria: string | null;
  error?: string;
};

export type TitleResult = { ok: boolean; error?: string; aviso?: string };

type Access = { userId: string; token: string; scopes: string[] };

export const reconnectText = (platform: StreamerPlatform) =>
  `Vuelve a conectar ${NAMES[platform]} en Conexiones para poder cambiar el título`;

function headers(platform: StreamerPlatform, token: string, json = false): Record<string, string> {
  const base: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (platform === "twitch") base["Client-Id"] = requireEnv("TWITCH_CLIENT_ID");
  if (json) base["Content-Type"] = "application/json";
  return base;
}

/** Error en español a partir de la respuesta de la plataforma. */
function statusError(platform: StreamerPlatform, status: number): string {
  if (status === 401) return `${NAMES[platform]} no acepta la conexión: vuelve a conectarla en Conexiones`;
  if (status === 403) return reconnectText(platform);
  if (status === 429) return `${NAMES[platform]} pide esperar un poco: prueba en unos segundos`;
  return `${NAMES[platform]} ha respondido con un error (${status})`;
}

const errorText = (platform: StreamerPlatform, error: unknown) =>
  error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")
    ? `${NAMES[platform]} no responde: prueba otra vez`
    : `No se ha podido hablar con ${NAMES[platform]}`;

// ───────────── leer ─────────────

async function readOne(platform: StreamerPlatform): Promise<PlatformTitle> {
  const empty: PlatformTitle = { conectado: false, permiso: false, titulo: null, categoria: null };
  let conn: Access | null;
  try {
    conn = await getStreamerAccess(platform);
  } catch {
    return { ...empty, conectado: true, error: `${NAMES[platform]}: la conexión ha caducado, vuelve a conectarla en Conexiones` };
  }
  if (!conn) return { ...empty, error: `${NAMES[platform]} no está conectado en Conexiones` };
  const permiso = conn.scopes.includes(TITLE_SCOPES[platform]);
  try {
    const url =
      platform === "twitch"
        ? `${HELIX}/channels?broadcaster_id=${encodeURIComponent(conn.userId)}`
        : `${KICK_API}/channels?broadcaster_user_id=${encodeURIComponent(conn.userId)}`;
    const res = await fetch(url, { headers: headers(platform, conn.token), signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { ...empty, conectado: true, permiso, error: statusError(platform, res.status) };
    const row = (await res.json())?.data?.[0] ?? {};
    const titulo = platform === "twitch" ? row.title : row.stream_title;
    const categoria = platform === "twitch" ? row.game_name : row.category?.name;
    return {
      conectado: true,
      permiso,
      titulo: typeof titulo === "string" ? titulo : null,
      categoria: typeof categoria === "string" && categoria ? categoria : null,
    };
  } catch (error) {
    return { ...empty, conectado: true, permiso, error: errorText(platform, error) };
  }
}

/** Título y categoría que tiene ahora cada plataforma. */
export async function getStreamTitles(): Promise<Record<StreamerPlatform, PlatformTitle>> {
  const [twitch, kick] = await Promise.all(STREAM_PLATFORMS.map(readOne));
  return { twitch, kick };
}

// ───────────── cambiar ─────────────

/** Id de la categoría con ese nombre exacto (sin mirar mayúsculas), o null si no está. */
async function findCategory(platform: StreamerPlatform, conn: Access, name: string): Promise<string | null> {
  const url =
    platform === "twitch"
      ? `${HELIX}/search/categories?query=${encodeURIComponent(name)}&first=50`
      : `${KICK_API}/categories?q=${encodeURIComponent(name)}`;
  const res = await fetch(url, { headers: headers(platform, conn.token), signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const list = (await res.json())?.data;
  const wanted = name.trim().toLowerCase();
  const hit = (Array.isArray(list) ? list : []).find(
    (item: { name?: unknown }) => typeof item?.name === "string" && item.name.trim().toLowerCase() === wanted
  );
  return hit?.id != null ? String(hit.id) : null;
}

async function setOne(platform: StreamerPlatform, titulo: string, categoria: string | null): Promise<TitleResult> {
  let conn: Access | null;
  try {
    conn = await getStreamerAccess(platform);
  } catch {
    return { ok: false, error: `${NAMES[platform]}: la conexión ha caducado, vuelve a conectarla en Conexiones` };
  }
  if (!conn) return { ok: false, error: `${NAMES[platform]} no está conectado en Conexiones` };
  if (!conn.scopes.includes(TITLE_SCOPES[platform])) return { ok: false, error: reconnectText(platform) };

  try {
    let aviso: string | undefined;
    let categoryId: string | null = null;
    if (categoria) {
      categoryId = await findCategory(platform, conn, categoria).catch(() => null);
      if (!categoryId) aviso = `No he encontrado la categoría «${categoria}» en ${NAMES[platform]}: solo se ha cambiado el título`;
    }
    const [url, body] =
      platform === "twitch"
        ? [
            `${HELIX}/channels?broadcaster_id=${encodeURIComponent(conn.userId)}`,
            { title: titulo, ...(categoryId ? { game_id: categoryId } : {}) },
          ]
        : [`${KICK_API}/channels`, { stream_title: titulo, ...(categoryId ? { category_id: Number(categoryId) } : {}) }];
    const res = await fetch(url, {
      method: "PATCH",
      headers: headers(platform, conn.token, true),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, error: statusError(platform, res.status) };
    return aviso ? { ok: true, aviso } : { ok: true };
  } catch (error) {
    return { ok: false, error: errorText(platform, error) };
  }
}

/** Pone el mismo título (y la categoría, si se pide) en Twitch y en Kick a la vez. */
export async function setStreamTitles(
  titulo: string,
  categoria: string | null = null
): Promise<Record<StreamerPlatform, TitleResult>> {
  const clean = titulo.replace(/\s+/g, " ").trim().slice(0, TITULO_DIRECTO_MAX);
  const [twitch, kick] = await Promise.all(STREAM_PLATFORMS.map((platform) => setOne(platform, clean, categoria)));
  return { twitch, kick };
}
