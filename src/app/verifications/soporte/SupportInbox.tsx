"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { ChatInboxItem, ChatMessage } from "@/app/utils/verification/chat";

/**
 * Bandeja del chat de soporte de capturas. Pregunta cada 5 s, solo con la
 * pestaña a la vista. A la izquierda las conversaciones (primero las que tienen
 * mensajes sin leer); a la derecha la elegida, con respuestas rápidas.
 */

const POLL_MS = 5000;
const MAX = 500;

const QUICK_REPLIES = [
  "La captura no se lee bien. ¿Puedes mandarla otra vez, sin recortar y con buena calidad?",
  "Falta que se vea tu nombre de usuario del casino en la captura.",
  "En la captura del depósito no se ve el importe ni la fecha.",
  "El usuario del casino no coincide con el de la captura.",
  "Ya está revisado, gracias por la paciencia.",
];

type RequestRow = { id: number; casino: string; casino_username: string; status: string; note: string | null; created_at: number };
type Thread = {
  messages: ChatMessage[];
  status: "open" | "closed" | null;
  user: { id: number; username: string | null; kick_username: string | null; twitch_username: string | null } | null;
  requests: RequestRow[];
};

const STATUS_TEXT: Record<string, string> = { pending: "Pendiente", approved: "Aprobada", rejected: "Rechazada", revoked: "Retirada" };

const time = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString("es-ES", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Madrid" });

/** Junta mensajes sin repetir ninguno y en orden. */
export function mergeMessages(current: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map((m) => [m.id, m]));
  for (const m of incoming) byId.set(m.id, m);
  return [...byId.values()].sort((a, b) => a.id - b.id);
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init, signal: AbortSignal.timeout(10_000) });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) throw new Error(data?.mensaje ?? data?.error ?? "No se ha podido completar");
  return data.data as T;
}

export default function SupportInbox() {
  const [filter, setFilter] = useState<"open" | "closed" | "all">("open");
  const [inbox, setInbox] = useState<ChatInboxItem[]>([]);
  const [available, setAvailable] = useState(true);
  const [offline, setOffline] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [thread, setThread] = useState<Thread | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [changingStatus, setChangingStatus] = useState(false);
  const lastId = useRef(0);
  // Conversación y filtro a la vista: una respuesta que llega tarde de otra
  // conversación (o de otro filtro) se descarta para no mezclar mensajes.
  const currentUser = useRef<number | null>(null);
  const currentFilter = useRef(filter);
  useEffect(() => {
    currentFilter.current = filter;
  }, [filter]);
  const bottom = useRef<HTMLDivElement>(null);

  const loadInbox = useCallback(async () => {
    try {
      const data = await api<{ available: boolean; items: ChatInboxItem[] }>(`/api/admin/verification-chat?status=${filter}`);
      if (currentFilter.current !== filter) return;
      setAvailable(data.available);
      setInbox(data.items);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, [filter]);

  const loadThread = useCallback(async (userId: number, full: boolean) => {
    try {
      const data = await api<Thread>(`/api/admin/verification-chat/${userId}?after=${full ? 0 : lastId.current}`);
      if (currentUser.current !== userId) return;
      if (full) setThread(data);
      // Sin repetir: una lectura completa y una de «lo nuevo» pueden cruzarse.
      else if (data.messages.length) setThread((prev) => (prev ? { ...prev, messages: mergeMessages(prev.messages, data.messages), status: data.status } : prev));
      const last = data.messages.at(-1);
      if (last) lastId.current = Math.max(lastId.current, last.id);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      void loadInbox();
      if (selected) void loadThread(selected, false);
    };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [loadInbox, loadThread, selected]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [thread?.messages.length]);

  const open = (userId: number) => {
    currentUser.current = userId;
    setSelected(userId);
    setThread(null);
    lastId.current = 0;
    void loadThread(userId, true);
  };

  const send = async (body: string) => {
    if (!selected || !body.trim() || sending) return;
    const userId = selected;
    setSending(true);
    try {
      const message = await api<ChatMessage>(`/api/admin/verification-chat/${userId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mensaje: body }),
      });
      if (currentUser.current === userId) {
        setThread((prev) => (prev ? { ...prev, messages: mergeMessages(prev.messages, [message]) } : prev));
        lastId.current = Math.max(lastId.current, message.id);
        setText("");
      }
      void loadInbox();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se ha podido enviar");
    } finally {
      setSending(false);
    }
  };

  const setStatus = async (status: "open" | "closed") => {
    if (!selected || changingStatus) return;
    const userId = selected;
    setChangingStatus(true);
    try {
      await api(`/api/admin/verification-chat/${userId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      if (currentUser.current === userId) setThread((prev) => (prev ? { ...prev, status } : prev));
      toast.success(status === "closed" ? "Conversación cerrada" : "Conversación reabierta");
      void loadInbox();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se ha podido cambiar");
    } finally {
      setChangingStatus(false);
    }
  };

  if (!available) {
    return (
      <p className="mt-6 rounded-md border p-4 text-sm text-muted-foreground">
        Falta aplicar la migración 0064 (chat de verificación) en Supabase.
      </p>
    );
  }

  const name = (item: { username: string | null; userId?: number }) => item.username || `Usuario ${item.userId ?? ""}`;

  return (
    <div className="mt-6 grid gap-4 lg:grid-cols-[320px_1fr]">
      <section className="rounded-md border">
        <div className="flex gap-1 border-b p-2">
          {(["open", "closed", "all"] as const).map((key) => (
            <Button key={key} size="sm" variant={filter === key ? "default" : "ghost"} onClick={() => setFilter(key)}>
              {key === "open" ? "Abiertas" : key === "closed" ? "Cerradas" : "Todas"}
            </Button>
          ))}
        </div>
        {offline && <p className="px-3 pt-2 text-xs text-amber-500">Reconectando…</p>}
        <ul className="max-h-[70vh] overflow-y-auto">
          {inbox.length === 0 && <li className="p-4 text-sm text-muted-foreground">No hay conversaciones.</li>}
          {inbox.map((item) => (
            <li key={item.userId}>
              <button
                type="button"
                onClick={() => open(item.userId)}
                className={`flex w-full flex-col gap-0.5 border-b px-3 py-2 text-left hover:bg-muted/50 ${selected === item.userId ? "bg-muted" : ""}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <b className="truncate text-sm">{name(item)}</b>
                  {item.unread > 0 && (
                    <span className="rounded-full bg-amber-500 px-2 text-xs font-bold text-black">{item.unread}</span>
                  )}
                </span>
                <span className="truncate text-xs text-muted-foreground">
                  {item.lastAuthor === "mod" ? "Tú: " : item.lastAuthor === "system" ? "Aviso: " : ""}
                  {item.lastBody}
                </span>
                <span className="text-[11px] text-muted-foreground">{time(item.lastMessageAt)}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className="flex min-h-[60vh] flex-col rounded-md border">
        {!selected ? (
          <p className="m-auto text-sm text-muted-foreground">Elige una conversación.</p>
        ) : !thread ? (
          <p className="m-auto text-sm text-muted-foreground">Cargando…</p>
        ) : (
          <>
            <header className="flex flex-wrap items-center justify-between gap-2 border-b p-3">
              <div>
                <b>{thread.user?.username ?? `Usuario ${selected}`}</b>
                <span className="ml-2 text-xs text-muted-foreground">
                  {[thread.user?.kick_username && `Kick: ${thread.user.kick_username}`, thread.user?.twitch_username && `Twitch: ${thread.user.twitch_username}`]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {thread.status === "closed" ? (
                <Button size="sm" variant="outline" disabled={changingStatus} onClick={() => setStatus("open")}>
                  Reabrir
                </Button>
              ) : (
                <Button size="sm" variant="outline" disabled={changingStatus} onClick={() => setStatus("closed")}>
                  Cerrar conversación
                </Button>
              )}
            </header>
            {thread.requests.length > 0 && (
              <div className="flex flex-wrap gap-2 border-b p-3 text-xs">
                {thread.requests.map((r) => (
                  <span key={r.id} className="rounded border px-2 py-1">
                    {r.casino} · {r.casino_username} · <b>{STATUS_TEXT[r.status] ?? r.status}</b>
                    {r.note ? `: ${r.note}` : ""}
                  </span>
                ))}
              </div>
            )}
            <div className="flex-1 space-y-2 overflow-y-auto p-3" style={{ maxHeight: "50vh" }}>
              {thread.messages.map((m) =>
                m.author === "system" ? (
                  <p key={m.id} className="mx-auto max-w-[90%] rounded bg-muted px-3 py-2 text-center text-xs text-muted-foreground">
                    {m.body} <span className="opacity-70">· {time(m.createdAt)}</span>
                  </p>
                ) : (
                  <div key={m.id} className={`flex ${m.author === "mod" ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-[75%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${
                        m.author === "mod" ? "bg-amber-500 text-black" : "bg-muted"
                      }`}
                    >
                      {m.body}
                      <div className="mt-1 text-[10px] opacity-70">
                        {m.author === "mod" && m.authorName ? `${m.authorName} · ` : ""}
                        {time(m.createdAt)}
                      </div>
                    </div>
                  </div>
                )
              )}
              <div ref={bottom} />
            </div>
            <div className="space-y-2 border-t p-3">
              <div className="flex flex-wrap gap-1">
                {QUICK_REPLIES.map((reply) => (
                  <Button key={reply} size="sm" variant="secondary" className="h-auto whitespace-normal text-left text-xs" onClick={() => setText(reply)}>
                    {reply}
                  </Button>
                ))}
              </div>
              <div className="flex gap-2">
                <Textarea
                  value={text}
                  maxLength={MAX}
                  placeholder="Escribe tu respuesta… (Enter envía, Mayús+Enter salto de línea)"
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send(text);
                    }
                  }}
                />
                <Button disabled={sending || !text.trim()} onClick={() => send(text)}>
                  Enviar
                </Button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
