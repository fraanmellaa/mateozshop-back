import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Chat de soporte de la verificación por capturas (migración 0064). Una
 * conversación por usuario: escribe el usuario desde la web, el equipo desde el
 * panel y el sistema al aprobar o rechazar una captura (con el motivo).
 *
 * Sin la migración aplicada no rompe nada: las lecturas devuelven vacío, los
 * mensajes del sistema no se guardan y escribir avisa de que no está disponible.
 */

export const CHAT_MAX_LENGTH = 500;
/** Segundos mínimos entre dos mensajes del usuario. */
export const CHAT_MIN_GAP_SECONDS = 2;

export type ChatAuthor = "user" | "mod" | "system";

export type ChatMessage = {
  id: number;
  author: ChatAuthor;
  /** Solo en los del equipo: quién contesta. */
  authorName: string | null;
  body: string;
  requestId: number | null;
  createdAt: number;
};

export type ChatInboxItem = {
  userId: number;
  username: string | null;
  status: "open" | "closed";
  lastMessageAt: number;
  lastAuthor: ChatAuthor;
  lastBody: string;
  unread: number;
};

export class ChatError extends Error {
  code: "INVALID_MESSAGE" | "TOO_FAST" | "UNAVAILABLE";
  status: number;
  constructor(code: ChatError["code"], status: number) {
    super(code);
    this.name = "ChatError";
    this.code = code;
    this.status = status;
  }
}

export const CHAT_ERROR_TEXT: Record<ChatError["code"], string> = {
  INVALID_MESSAGE: "Escribe un mensaje (como mucho 500 caracteres).",
  TOO_FAST: "Espera un par de segundos antes de mandar otro mensaje.",
  UNAVAILABLE: "El chat de soporte no está disponible ahora mismo.",
};

const URL_RE = /\b(?:https?:\/\/|www\.)\S+/gi;

/**
 * Limpia un mensaje antes de guardarlo: sin caracteres de control, sin más de
 * dos saltos de línea seguidos, recortado y, si lo escribe un usuario, sin
 * enlaces (se cambian por «[enlace]»: el chat no sirve para mandar webs).
 * null si se queda vacío o pasa del límite.
 */
export function cleanChatMessage(raw: unknown, author: ChatAuthor): string | null {
  if (typeof raw !== "string") return null;
  let text = raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (author === "user") text = text.replace(URL_RE, "[enlace]");
  if (!text || text.length > CHAT_MAX_LENGTH) return null;
  return text;
}

const isMissing = (error: { code?: string; message?: string } | null) =>
  !!error &&
  (error.code === "42P01" ||
    error.code === "42883" ||
    error.code === "PGRST202" ||
    error.code === "PGRST205" ||
    /verification_(chats|messages|chat_)/.test(error.message ?? ""));

const toMessage = (row: Record<string, unknown>): ChatMessage => ({
  id: Number(row.id),
  author: row.author as ChatAuthor,
  authorName: typeof row.author_name === "string" ? row.author_name : null,
  body: String(row.body ?? ""),
  requestId: row.request_id === null || row.request_id === undefined ? null : Number(row.request_id),
  createdAt: Number(row.created_at),
});

async function post(userId: number, author: ChatAuthor, authorName: string | null, body: string, requestId: number | null) {
  const { data, error } = await getSupabaseAdmin().rpc("verification_chat_post", {
    p_user_id: userId,
    p_author: author,
    p_author_name: authorName,
    p_body: body,
    p_request_id: requestId,
    p_min_gap: CHAT_MIN_GAP_SECONDS,
  });
  if (error) {
    if (/TOO_FAST/.test(error.message ?? "")) throw new ChatError("TOO_FAST", 429);
    if (/INVALID_REQUEST/.test(error.message ?? "")) throw new ChatError("INVALID_MESSAGE", 400);
    if (isMissing(error)) throw new ChatError("UNAVAILABLE", 503);
    throw error;
  }
  return toMessage(data as Record<string, unknown>);
}

/** Mensaje del usuario desde la web. */
export async function sendUserChatMessage(userId: number, raw: unknown): Promise<ChatMessage> {
  const body = cleanChatMessage(raw, "user");
  if (!body) throw new ChatError("INVALID_MESSAGE", 400);
  return post(userId, "user", null, body, null);
}

/** Respuesta del equipo desde el panel. */
export async function sendModChatMessage(userId: number, moderator: string, raw: unknown): Promise<ChatMessage> {
  const body = cleanChatMessage(raw, "mod");
  if (!body) throw new ChatError("INVALID_MESSAGE", 400);
  return post(userId, "mod", moderator, body, null);
}

/** Texto del aviso automático al aprobar o rechazar una captura (puro, para probarlo). */
export function reviewNoticeText(casino: string, approved: boolean, note: string | null): string {
  if (approved) return `✅ Tu verificación en ${casino} está aprobada. ¡Ya tienes acceso a los premios VIP!`;
  const clean = note?.trim() ?? "";
  // El motivo acaba en punto, para que no se junte con la frase siguiente.
  const reason = clean ? ` Motivo: ${/[.!?…]$/.test(clean) ? clean : `${clean}.`}` : "";
  return `❌ Tu verificación en ${casino} se ha rechazado.${reason} Si crees que es un error o tienes dudas, escríbenos aquí.`;
}

/** Aviso del sistema al resolver una captura. Nunca lanza: el chat es accesorio a la verificación. */
export async function postReviewNotice(
  userId: number,
  requestId: number,
  casino: string,
  approved: boolean,
  note: string | null
): Promise<void> {
  try {
    const body = reviewNoticeText(casino, approved, note).slice(0, 800);
    await post(userId, "system", null, body, requestId);
  } catch (error) {
    if (!(error instanceof ChatError && error.code === "UNAVAILABLE")) {
      console.error("[CHAT VERIFICACIÓN] no se pudo apuntar el aviso:", error);
    }
  }
}

async function readMessages(userId: number, afterId: number): Promise<ChatMessage[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("verification_messages")
    .select("id, author, author_name, body, request_id, created_at")
    .eq("user_id", userId)
    .gt("id", afterId)
    .order("id", { ascending: true })
    .limit(200);
  if (error) {
    if (isMissing(error)) return [];
    throw error;
  }
  return (data ?? []).map((row) => toMessage(row as Record<string, unknown>));
}

async function chatRow(userId: number) {
  const { data, error } = await getSupabaseAdmin()
    .from("verification_chats")
    .select("status, user_read_id, mod_read_id")
    .eq("user_id", userId)
    .limit(1);
  if (error) {
    if (isMissing(error)) return null;
    throw error;
  }
  return (data?.[0] as { status: "open" | "closed"; user_read_id: number; mod_read_id: number } | undefined) ?? null;
}

async function markRead(userId: number, side: "user" | "mod", lastId: number) {
  const column = side === "user" ? "user_read_id" : "mod_read_id";
  const { error } = await getSupabaseAdmin()
    .from("verification_chats")
    .update({ [column]: lastId })
    .eq("user_id", userId)
    .lt(column, lastId);
  if (error && !isMissing(error)) console.error("[CHAT VERIFICACIÓN] no se pudo marcar como leído:", error.message);
}

/**
 * La conversación de un usuario, vista por él (`side: "user"`) o por el equipo
 * (`side: "mod"`). Con `afterId` solo los mensajes nuevos. Marca como leído lo
 * que devuelve. `unread`: cuántos le quedan por leer a ese lado antes de abrirla.
 */
export async function getChat(userId: number, side: "user" | "mod", afterId = 0) {
  const [chat, messages] = await Promise.all([chatRow(userId), readMessages(userId, afterId)]);
  const readId = chat ? Number(side === "user" ? chat.user_read_id : chat.mod_read_id) : 0;
  const fromOther = (m: ChatMessage) => (side === "user" ? m.author !== "user" : m.author === "user");
  const unread = messages.filter((m) => m.id > readId && fromOther(m)).length;
  const last = messages.at(-1);
  if (chat && last && last.id > readId) await markRead(userId, side, last.id);
  return { status: chat?.status ?? null, messages, unread };
}

/** Cuántos mensajes nuevos del equipo tiene el usuario (para el punto del menú). Nunca lanza. */
export async function getUserUnreadCount(userId: number): Promise<number> {
  try {
    const chat = await chatRow(userId);
    if (!chat) return 0;
    const { count, error } = await getSupabaseAdmin()
      .from("verification_messages")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .neq("author", "user")
      .gt("id", Number(chat.user_read_id));
    if (error) return 0;
    return count ?? 0;
  } catch {
    return 0;
  }
}

/** Bandeja del panel. */
export async function listChatInbox(status: "open" | "closed" | "all" = "open"): Promise<{ available: boolean; items: ChatInboxItem[] }> {
  const { data, error } = await getSupabaseAdmin().rpc("verification_chat_inbox", {
    p_status: status === "all" ? null : status,
    p_limit: 100,
  });
  if (error) {
    if (isMissing(error)) return { available: false, items: [] };
    throw error;
  }
  const items = (Array.isArray(data) ? data : []).map((raw) => {
    const row = raw as Record<string, unknown>;
    return {
      userId: Number(row.user_id),
      username: typeof row.username === "string" ? row.username : null,
      status: row.status === "closed" ? "closed" : "open",
      lastMessageAt: Number(row.last_message_at),
      lastAuthor: row.last_author as ChatAuthor,
      lastBody: String(row.last_body ?? ""),
      unread: Number(row.unread) || 0,
    } satisfies ChatInboxItem;
  });
  return { available: true, items };
}

/** Cierra (o reabre) una conversación desde el panel. */
export async function setChatStatus(userId: number, status: "open" | "closed"): Promise<void> {
  const { error } = await getSupabaseAdmin().from("verification_chats").update({ status }).eq("user_id", userId);
  if (error) {
    if (isMissing(error)) throw new ChatError("UNAVAILABLE", 503);
    throw error;
  }
}
