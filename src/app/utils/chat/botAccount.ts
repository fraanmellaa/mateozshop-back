import { createHash, createHmac, randomBytes } from "crypto";
import { SignJWT, jwtVerify } from "jose";

import {
  KICK_AUTHORIZE_URL,
  KICK_TOKEN_URL,
  TWITCH_AUTHORIZE_URL,
  type Tokens,
  fetchIdentity,
  kickCreds,
  requestTokens,
} from "@/app/utils/live/connections";
import { TWITCH_TOKEN_URL } from "@/app/utils/twitch/helix";
import { derivedSecret, requireEnv } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * La cuenta del bot del chat (mateozshop): una cuenta aparte en Kick y otra en
 * Twitch, mod del canal, que es la que escribe. Se conecta una vez desde
 * Ajustes → «Bot del chat» con su propio OAuth y sus tokens se guardan en
 * `chat_bot_tokens` (migración 0053). La conexión del canal
 * (`streamer_connections`) no se usa para escribir.
 *
 * Los tokens no salen de este módulo: ni por una API ni hacia la web.
 */
export type BotPlatform = "kick" | "twitch";
export const BOT_PLATFORMS: readonly BotPlatform[] = ["kick", "twitch"];

// Kick: escribir en el chat y leer quién es la cuenta. Twitch: escribir en el
// chat como usuario (user:bot es lo que pide Twitch a una cuenta que actúa de bot).
const SCOPES: Record<BotPlatform, string> = {
  kick: "chat:write user:read",
  twitch: "user:write:chat user:bot",
};

/** El token se renueva solo cuando le quedan menos de 5 minutos. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 300);

export class BotAccountError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = "BotAccountError";
    this.code = code;
  }
}

export const BOT_ACCOUNT_MESSAGES: Record<string, string> = {
  INVALID_STATE: "La autorización ha caducado. Vuelve a pulsar «Conectar».",
  OAUTH_FAILED: "La plataforma no ha dado el permiso. Inténtalo otra vez.",
  AUTHORIZATION_DENIED: "No se ha concedido el permiso.",
  NOT_AVAILABLE: "Falta aplicar la migración 0053 en Supabase.",
  MISSING_ENV: "Faltan variables de entorno de esa plataforma.",
  INTERNAL_SERVER_ERROR: "Error interno al conectar la cuenta.",
};

/** Variables de entorno que hacen falta para conectar la cuenta del bot (las mismas del canal). */
export function botMissingEnv(platform: BotPlatform): string[] {
  const names =
    platform === "kick"
      ? ["NEXT_PUBLIC_KICK_CLIENT_ID", "KICK_CLIENT_SECRET", "KICK_BROADCASTER_USER_ID", "BACKEND_BASE_URL"]
      : ["TWITCH_CLIENT_ID", "TWITCH_CLIENT_SECRET", "TWITCH_BROADCASTER_ID", "BACKEND_BASE_URL"];
  return names.filter((name) => !process.env[name]);
}

/** URL de vuelta del OAuth del bot: hay que darla de alta en la app de Kick y en la de Twitch. */
export function botRedirectUri(platform: BotPlatform): string {
  const base = (process.env.STREAMER_OAUTH_REDIRECT_BASE || requireEnv("BACKEND_BASE_URL")).replace(/\/+$/, "");
  return `${base}/api/admin/chat-bot/callback/${platform}`;
}

// ───────────── OAuth ─────────────

const stateSecret = () => new TextEncoder().encode(derivedSecret("chat-bot-state"));

const verifierFor = (platform: BotPlatform, nonce: string) =>
  createHmac("sha256", derivedSecret("chat-bot-pkce")).update(`${platform}:${nonce}`).digest("base64url");

/** URL de autorización con `state` firmado (10 min). Kick usa PKCE derivado en servidor. */
export async function createBotAuthUrl(platform: BotPlatform): Promise<string> {
  const nonce = randomBytes(16).toString("hex");
  const state = await new SignJWT({ platform, nonce, purpose: "chat-bot" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(stateSecret());

  if (platform === "kick") {
    const params = new URLSearchParams({
      response_type: "code",
      client_id: kickCreds().clientId,
      redirect_uri: botRedirectUri("kick"),
      scope: SCOPES.kick,
      code_challenge: createHash("sha256").update(verifierFor("kick", nonce)).digest("base64url"),
      code_challenge_method: "S256",
      state,
    });
    return `${KICK_AUTHORIZE_URL}?${params}`;
  }

  const params = new URLSearchParams({
    response_type: "code",
    client_id: requireEnv("TWITCH_CLIENT_ID"),
    redirect_uri: botRedirectUri("twitch"),
    scope: SCOPES.twitch,
    state,
    // Siempre pregunta con qué cuenta: tiene que ser la del bot, no la del canal.
    force_verify: "true",
  });
  return `${TWITCH_AUTHORIZE_URL}?${params}`;
}

async function verifyState(platform: BotPlatform, state: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(state, stateSecret(), { algorithms: ["HS256"] });
    if (payload.platform !== platform || payload.purpose !== "chat-bot") return null;
    return typeof payload.nonce === "string" ? payload.nonce : null;
  } catch {
    return null;
  }
}

const isMissing = (error: { code?: string; message?: string } | null) =>
  Boolean(error) &&
  (error?.code === "PGRST205" || error?.code === "42P01" || /could not find the table/i.test(String(error?.message || "")));

const expiresAt = (tokens: Tokens) => (tokens.expires_at ? new Date(tokens.expires_at * 1000).toISOString() : null);

/** Cierra el OAuth: canjea el código, mira qué cuenta es y guarda sus tokens. */
export async function completeBotConnection(platform: BotPlatform, code: string, state: string): Promise<void> {
  const nonce = await verifyState(platform, state);
  if (!nonce) throw new BotAccountError("INVALID_STATE");

  let tokens: Tokens;
  let identity: { id: string; username: string | null };
  try {
    tokens =
      platform === "kick"
        ? await requestTokens(KICK_TOKEN_URL, {
            grant_type: "authorization_code",
            client_id: kickCreds().clientId,
            client_secret: kickCreds().clientSecret,
            redirect_uri: botRedirectUri("kick"),
            code_verifier: verifierFor("kick", nonce),
            code,
          })
        : await requestTokens(TWITCH_TOKEN_URL, {
            grant_type: "authorization_code",
            client_id: requireEnv("TWITCH_CLIENT_ID"),
            client_secret: requireEnv("TWITCH_CLIENT_SECRET"),
            redirect_uri: botRedirectUri("twitch"),
            code,
          });
    identity = await fetchIdentity(platform, tokens.access_token);
  } catch (error) {
    console.error(`[BOT] ${platform}: no se pudo conectar la cuenta:`, errorText(error));
    throw new BotAccountError("OAUTH_FAILED");
  }

  const { error } = await getSupabaseAdmin()
    .from("chat_bot_tokens")
    .upsert(
      {
        plataforma: platform,
        user_id: identity.id,
        nombre: identity.username,
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: expiresAt(tokens),
        ultimo_error: null,
        actualizado_en: new Date().toISOString(),
      },
      { onConflict: "plataforma" }
    );
  if (error) {
    if (isMissing(error)) throw new BotAccountError("NOT_AVAILABLE");
    throw error;
  }
}

export async function disconnectBot(platform: BotPlatform): Promise<void> {
  const { error } = await getSupabaseAdmin().from("chat_bot_tokens").delete().eq("plataforma", platform);
  if (error && !isMissing(error)) throw error;
}

// ───────────── token para escribir ─────────────

type Row = {
  plataforma: BotPlatform;
  user_id: string;
  nombre: string | null;
  access_token: string;
  refresh_token: string | null;
  expires_at: string | null;
  ultimo_error: string | null;
};

async function getRow(platform: BotPlatform): Promise<Row | null> {
  const { data, error } = await getSupabaseAdmin().from("chat_bot_tokens").select("*").eq("plataforma", platform).limit(1);
  if (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  return (data?.[0] as Row | undefined) ?? null;
}

/** Renueva el token. Si falla, lo deja apuntado: en Ajustes sale «desconectado». */
async function refresh(row: Row): Promise<Row | null> {
  if (!row.refresh_token) return null;
  try {
    const tokens =
      row.plataforma === "kick"
        ? await requestTokens(KICK_TOKEN_URL, {
            grant_type: "refresh_token",
            client_id: kickCreds().clientId,
            client_secret: kickCreds().clientSecret,
            refresh_token: row.refresh_token,
          })
        : await requestTokens(TWITCH_TOKEN_URL, {
            grant_type: "refresh_token",
            client_id: requireEnv("TWITCH_CLIENT_ID"),
            client_secret: requireEnv("TWITCH_CLIENT_SECRET"),
            refresh_token: row.refresh_token,
          });
    const next: Row = {
      ...row,
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token ?? row.refresh_token,
      expires_at: expiresAt(tokens),
      ultimo_error: null,
    };
    const { error } = await getSupabaseAdmin()
      .from("chat_bot_tokens")
      .update({
        access_token: next.access_token,
        refresh_token: next.refresh_token,
        expires_at: next.expires_at,
        ultimo_error: null,
        actualizado_en: new Date().toISOString(),
      })
      .eq("plataforma", row.plataforma);
    if (error) throw error;
    return next;
  } catch (error) {
    // Otra petición puede haberlo renovado a la vez (Kick invalida el refresh
    // token ya usado): si en la base hay un token nuevo y vigente, vale ese y
    // no se marca la cuenta como desconectada.
    const latest = await getRow(row.plataforma).catch(() => null);
    if (latest && latest.access_token !== row.access_token && !latest.ultimo_error && !needsRefresh(latest)) {
      return latest;
    }
    console.error(`[BOT] ${row.plataforma}: no se pudo renovar el token:`, errorText(error));
    await getSupabaseAdmin()
      .from("chat_bot_tokens")
      .update({ ultimo_error: errorText(error), actualizado_en: new Date().toISOString() })
      .eq("plataforma", row.plataforma);
    return null;
  }
}

const needsRefresh = (row: Row) =>
  row.expires_at !== null && new Date(row.expires_at).getTime() - Date.now() < REFRESH_MARGIN_MS;

export type BotCredentials = { userId: string; accessToken: string };

/**
 * Con qué escribir en esa plataforma: el id de la cuenta del bot y su token
 * (renovado si le quedan menos de 5 minutos). null si no está conectada o el
 * token ya no se puede renovar. Solo para `utils/chat/send`.
 */
export async function getBotCredentials(platform: BotPlatform): Promise<BotCredentials | null> {
  let row = await getRow(platform);
  if (!row) return null;
  if (needsRefresh(row)) row = await refresh(row);
  return row ? { userId: row.user_id, accessToken: row.access_token } : null;
}

/** ¿Hay cuenta del bot conectada en esa plataforma? */
export async function isBotConnected(platform: BotPlatform): Promise<boolean> {
  try {
    const row = await getRow(platform);
    return Boolean(row && !row.ultimo_error);
  } catch {
    return false;
  }
}

// ───────────── estado para Ajustes (sin tokens) ─────────────

export type BotStatus = {
  plataforma: BotPlatform;
  /** Variables de entorno que faltan para poder conectar. */
  faltan: string[];
  conectado: boolean;
  /** Estaba conectada pero el token ya no se renueva: hay que volver a conectar. */
  desconectado: boolean;
  nombre: string | null;
  /** La cuenta conectada es la del propio canal, no una cuenta aparte. */
  esElCanal: boolean;
  redirectUri: string | null;
};

/** Estado de la cuenta del bot en cada plataforma. `available: false` sin la migración 0053. */
export async function listBotStatus(): Promise<{ available: boolean; items: BotStatus[] }> {
  const { error } = await getSupabaseAdmin().from("chat_bot_tokens").select("plataforma").limit(1);
  if (error && isMissing(error)) return { available: false, items: [] };

  const items = await Promise.all(
    BOT_PLATFORMS.map(async (platform): Promise<BotStatus> => {
      const row = await getRow(platform).catch(() => null);
      const channel = platform === "kick" ? process.env.KICK_BROADCASTER_USER_ID : process.env.TWITCH_BROADCASTER_ID;
      const canUrl = Boolean(process.env.STREAMER_OAUTH_REDIRECT_BASE || process.env.BACKEND_BASE_URL);
      return {
        plataforma: platform,
        faltan: botMissingEnv(platform),
        conectado: Boolean(row && !row.ultimo_error),
        desconectado: Boolean(row?.ultimo_error),
        nombre: row?.nombre ?? null,
        esElCanal: Boolean(row && channel && row.user_id === channel),
        redirectUri: canUrl ? botRedirectUri(platform) : null,
      };
    })
  );
  return { available: true, items };
}
