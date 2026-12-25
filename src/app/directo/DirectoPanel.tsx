"use client";

import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CloudRain, Coins, LogOut, Plus, RefreshCw, RotateCcw, Search, Smile, Timer, Type, X } from "lucide-react";
import { toast } from "sonner";

import type { PlatformTitle, TitleResult } from "@/app/utils/live/title";
import type { PanelAction } from "@/app/utils/panel/actions";
import type { DirectoClassic, DirectoLastClassic, DirectoState, DirectoTemplate } from "@/app/utils/panel/directo";
import {
  LLUVIA_BOTONES,
  LLUVIA_MAX,
  LLUVIA_MIN,
  TITULO_CATEGORIAS,
  TITULO_DIRECTO_MAX,
} from "@/app/utils/panel/schemas";

import { TITLE_EMOJIS, insertEmoji, suggestTitles } from "./titleIdeas";

/**
 * Panel del directo. Una columna en móvil, dos en ordenador. Pide el estado a
 * /api/directo/estado cada 2 segundos y manda cada acción a /api/directo/*.
 * Se confirma antes de anular y de dar un resultado; lo demás va de un toque.
 * Mientras una acción se envía, los botones quedan desactivados.
 */

type Yo = { usuario: string; rol: "admin" | "mod" };
type Slot = { id: number; nombre: string; proveedor: string; imagen: string | null };
type Act = (path: string, body: Record<string, unknown>, done?: string) => Promise<boolean>;

const POLL_MS = 2000;

// ───────────── formato ─────────────

const fmt = (value: number) => Math.round(value).toLocaleString("es-ES", { useGrouping: "always" });
const fmtEur = (value: number) => value.toLocaleString("es-ES", { maximumFractionDigits: 2, useGrouping: "always" });
const fmtTime = (seconds: number) =>
  new Date(seconds * 1000).toLocaleTimeString("es-ES", { timeZone: "Europe/Andorra", hour: "2-digit", minute: "2-digit" });

function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** "1.234,5" o "1234.5" -> 1234.5; null si no es un número. */
function parseNumber(raw: string): number | null {
  const text = raw.trim().replace(/[\s€]/g, "");
  if (!text) return null;
  const normalized = text.includes(",") ? text.replace(/\./g, "").replace(",", ".") : text;
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null;
}

const ORIGEN: Record<string, { texto: string; color: string }> = {
  kick: { texto: "Kick", color: "#53fc18" },
  twitch: { texto: "Twitch", color: "#a970ff" },
  discord: { texto: "Discord", color: "#8c9eff" },
  web: { texto: "Extensión", color: "#ffb020" },
};

function actionText(action: PanelAction): string {
  const d = action.datos;
  switch (action.accion) {
    case "abrir-bono":
      return `abrió el «¿cuánto paga?»${d.segundos ? ` (${d.segundos} s)` : ""}`;
    case "cerrar-bono":
      return "cerró la votación del bono";
    case "resultado-bono":
      return `dio el resultado del bono: ${fmtEur(Number(d.euros) || 0)} €`;
    case "anular-bono":
      return "anuló el «¿cuánto paga?»";
    case "abrir-apuesta":
      return `abrió una predicción con puntos${d.titulo ? `: ${String(d.titulo)}` : ""}`;
    case "cerrar-apuesta":
      return "cerró las apuestas";
    case "ganadora-apuesta":
      return `dio por ganadora la ${String(d.opcion ?? "")}`;
    case "anular-apuesta":
      return "anuló la predicción con puntos";
    case "lluvia":
      return `lanzó una lluvia de ${fmt(Number(d.puntos) || 0)} pts a ${fmt(Number(d.personas) || 0)} personas`;
    case "titulo":
      return `cambió el título del directo: ${String(d.titulo ?? "")}${d.categoria ? ` (${String(d.categoria)})` : ""}`;
    default:
      return action.accion;
  }
}

// ───────────── piezas ─────────────

const cardClass = "rounded-2xl border border-[#1c2433] bg-[#111723] p-4 sm:p-5";
const inputClass =
  "h-11 w-full rounded-xl border border-[#243045] bg-[#0b1019] px-3 text-base text-[#e9edf5] outline-none placeholder:text-[#5d6880] focus:border-[#ffb020]";
const labelClass = "mb-1.5 block text-xs font-semibold uppercase tracking-wide text-[#8a94a8]";

function Btn({
  children,
  onClick,
  disabled,
  kind = "soft",
  className = "",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  kind?: "gold" | "soft" | "danger";
  className?: string;
}) {
  const kinds = {
    gold: "bg-[#ffb020] text-[#1a1205] hover:bg-[#ffc14d]",
    soft: "border border-[#243045] bg-[#161d2b] text-[#e9edf5] hover:border-[#3a4a66]",
    danger: "border border-[#4a2630] bg-[#1d1216] text-[#ff8f9c] hover:border-[#7a3644]",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`min-h-11 rounded-xl px-4 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${kinds[kind]} ${className}`}
    >
      {children}
    </button>
  );
}

/** Botón que pide confirmación antes de actuar: al pulsarlo sale la pregunta con «Sí» y «No». */
function ConfirmBtn({
  children,
  question,
  yes = "Sí",
  onConfirm,
  disabled,
  kind = "danger",
  className = "",
}: {
  children: ReactNode;
  question: string;
  yes?: string;
  onConfirm: () => void;
  disabled?: boolean;
  kind?: "gold" | "soft" | "danger";
  className?: string;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Btn kind={kind} disabled={disabled} className={className} onClick={() => setAsking(true)}>
        {children}
      </Btn>
    );
  }
  return (
    <div
      className={`col-span-full rounded-xl border border-[#243045] bg-[#0b1019] p-3 ${className}`}
      role="alertdialog"
      aria-label={question}
    >
      <p className="text-sm font-semibold">{question}</p>
      <div className="mt-2 flex gap-2">
        <Btn
          kind={kind === "danger" ? "danger" : "gold"}
          disabled={disabled}
          className="flex-1"
          onClick={() => {
            setAsking(false);
            onConfirm();
          }}
        >
          {yes}
        </Btn>
        <Btn className="flex-1" onClick={() => setAsking(false)}>
          No
        </Btn>
      </div>
    </div>
  );
}

function Pills<T extends string | number | null>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
          className={`min-h-11 rounded-xl border px-4 text-sm font-bold transition-colors ${
            option.value === value
              ? "border-[#ffb020] bg-[#ffb020]/10 text-[#ffb020]"
              : "border-[#243045] bg-[#161d2b] text-[#c3cbda] hover:border-[#3a4a66]"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#1c2433] bg-[#0b1019] px-3 py-2">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-[#8a94a8]">{label}</div>
      <div className="text-lg font-extrabold">{value}</div>
    </div>
  );
}

function CardTitle({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <h2 className="mb-4 flex items-center gap-2 text-base font-extrabold">
      <span className="text-[#ffb020]">{icon}</span>
      {children}
    </h2>
  );
}

// ───────────── «¿Cuánto paga el bono?» ─────────────

function SlotSearch({ slot, onPick }: { slot: Slot | null; onPick: (slot: Slot | null) => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Slot[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/directo/slots?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        const data = await response.json();
        if (data?.success) setResults(data.slots as Slot[]);
      } catch {
        /* se queda con lo que había */
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, open]);

  if (slot) {
    return (
      <div className="flex items-center gap-3 rounded-xl border border-[#243045] bg-[#0b1019] p-2">
        {slot.imagen ? (
          // eslint-disable-next-line @next/next/no-img-element -- /_next/image solo responde al admin
          <img src={slot.imagen} alt="" className="h-12 w-12 rounded-lg object-cover" />
        ) : (
          <div className="h-12 w-12 rounded-lg bg-[#161d2b]" />
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate font-bold">{slot.nombre}</div>
          <div className="truncate text-xs text-[#8a94a8]">{slot.proveedor}</div>
        </div>
        <button type="button" aria-label="Quitar el slot" className="p-2 text-[#8a94a8] hover:text-white" onClick={() => onPick(null)}>
          <X size={18} />
        </button>
      </div>
    );
  }

  return (
    <div>
      <div className="relative">
        <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#5d6880]" />
        <input
          className={`${inputClass} pl-9`}
          placeholder="Buscar slot (opcional)"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
        />
      </div>
      {open && results.length > 0 && (
        <ul className="mt-2 max-h-56 overflow-y-auto rounded-xl border border-[#243045] bg-[#0b1019]">
          {results.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="flex w-full items-center gap-3 px-2 py-2 text-left hover:bg-[#161d2b]"
                onClick={() => {
                  onPick(item);
                  setOpen(false);
                  setQuery("");
                }}
              >
                {item.imagen ? (
                  // eslint-disable-next-line @next/next/no-img-element -- /_next/image solo responde al admin
                  <img src={item.imagen} alt="" className="h-9 w-9 rounded-md object-cover" />
                ) : (
                  <div className="h-9 w-9 rounded-md bg-[#161d2b]" />
                )}
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{item.nombre}</span>
                  <span className="block truncate text-xs text-[#8a94a8]">{item.proveedor}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const bonusTitle = (slot: Slot | null) => (slot ? `¿Cuánto paga el bono de ${slot.nombre}?` : "¿Cuánto paga el bono?");

const PREMIOS_RAPIDOS = [500, 1000, 2500];

function BonusForm({ act, busy, defaultPrize }: { act: Act; busy: boolean; defaultPrize: number }) {
  // Premio del ganador: viene con el de la última (o el de ajustes) y se puede cambiar.
  const [prize, setPrize] = useState(String(defaultPrize));
  const premio = parseNumber(prize);
  const prizeValid = premio !== null && Number.isInteger(premio) && premio >= 100 && premio <= 50_000;
  const [slot, setSlot] = useState<Slot | null>(null);
  const [bet, setBet] = useState("");
  const [title, setTitle] = useState(bonusTitle(null));
  // El título se rellena solo hasta que alguien lo escribe a mano.
  const [edited, setEdited] = useState(false);
  const [seconds, setSeconds] = useState(60);

  const pick = (next: Slot | null) => {
    setSlot(next);
    if (!edited) setTitle(bonusTitle(next));
  };
  const apuesta = bet.trim() === "" ? null : parseNumber(bet);
  const valid = prizeValid && title.trim().length >= 3 && (bet.trim() === "" || (apuesta !== null && apuesta > 0));

  return (
    <div className="grid gap-4">
      <div>
        <span className={labelClass}>Slot</span>
        <SlotSearch slot={slot} onPick={pick} />
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
        <div>
          <label className={labelClass} htmlFor="bono-titulo">
            Título
          </label>
          <input
            id="bono-titulo"
            className={inputClass}
            value={title}
            maxLength={200}
            onChange={(e) => {
              setTitle(e.target.value);
              setEdited(true);
            }}
          />
        </div>
        <div>
          <label className={labelClass} htmlFor="bono-apuesta">
            Apuesta (€)
          </label>
          <input
            id="bono-apuesta"
            className={inputClass}
            inputMode="decimal"
            placeholder="Opcional"
            value={bet}
            onChange={(e) => setBet(e.target.value)}
          />
        </div>
      </div>
      <div>
        <label className={labelClass} htmlFor="bono-premio">
          Premio (puntos)
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="bono-premio"
            className={`${inputClass} w-32`}
            inputMode="numeric"
            value={prize}
            onChange={(e) => setPrize(e.target.value)}
          />
          {PREMIOS_RAPIDOS.map((value) => (
            <Btn key={value} onClick={() => setPrize(String(value))}>
              {String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}
            </Btn>
          ))}
        </div>
        {!prizeValid && <p className="mt-1 text-xs text-[#ff4d6d]">Entre 100 y 50.000 puntos.</p>}
      </div>
      <div>
        <span className={labelClass}>Tiempo para votar</span>
        <Pills
          value={seconds}
          onChange={setSeconds}
          options={[
            { value: 30, label: "30 s" },
            { value: 60, label: "60 s" },
            { value: 90, label: "90 s" },
            { value: 120, label: "2 min" },
            // 0 = sin tiempo: la votación se cierra a mano con el botón.
            { value: 0, label: "Hasta que se cierre" },
          ]}
        />
      </div>
      <Btn
        kind="gold"
        className="min-h-14 text-base"
        disabled={busy || !valid}
        onClick={() =>
          act(
            "abrir-bono",
            {
              titulo: title.trim(),
              segundos: seconds,
              ...(premio !== null ? { premio } : {}),
              ...(slot ? { slotId: slot.id } : {}),
              ...(apuesta ? { apuesta } : {}),
            },
            "Predicción abierta"
          )
        }
      >
        Abrir predicción
      </Btn>
    </div>
  );
}

function BonusResultForm({ id, act, busy }: { id: number; act: Act; busy: boolean }) {
  const [text, setText] = useState("");
  const [preview, setPreview] = useState<{
    euros: number;
    ganador: { nombre: string; numero: number } | null;
    empate: string[] | null;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const euros = parseNumber(text);

  const look = async () => {
    if (euros === null) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/directo/vista-previa?id=${id}&euros=${euros}`);
      const data = await response.json();
      if (!response.ok || !data?.success) throw new Error(data?.error ?? "Error");
      setPreview({ euros, ganador: data.ganador ?? null, empate: Array.isArray(data.empate) ? data.empate : null });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se ha podido calcular");
    } finally {
      setLoading(false);
    }
  };

  if (preview) {
    return (
      <div className="rounded-xl border border-[#243045] bg-[#0b1019] p-4">
        <p className="text-sm text-[#8a94a8]">Ha pagado {fmtEur(preview.euros)} €</p>
        <p className="mt-1 text-lg font-extrabold">
          {preview.empate
            ? `Empate entre ${preview.empate.join(", ")}: el ganador se sortea al confirmar`
            : preview.ganador
              ? `Gana ${preview.ganador.nombre} con ${fmtEur(preview.ganador.numero)} €`
              : "No ha votado nadie: no habrá ganador"}
        </p>
        <div className="mt-3 flex gap-2">
          <Btn
            kind="gold"
            className="flex-1"
            disabled={busy}
            onClick={async () => {
              if (await act("resultado-bono", { id, euros: preview.euros }, "Resultado dado")) setPreview(null);
            }}
          >
            Confirmar
          </Btn>
          <Btn className="flex-1" disabled={busy} onClick={() => setPreview(null)}>
            Cambiar
          </Btn>
        </div>
      </div>
    );
  }

  return (
    <div>
      <label className={labelClass} htmlFor="bono-resultado">
        ¿Cuánto ha pagado? (€)
      </label>
      <div className="flex gap-2">
        <input
          id="bono-resultado"
          className={inputClass}
          inputMode="decimal"
          placeholder="287,50"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && look()}
        />
        <Btn kind="gold" disabled={busy || loading || euros === null} onClick={look}>
          Dar resultado
        </Btn>
      </div>
    </div>
  );
}

function BonusCard({ state, now, act, busy }: { state: DirectoState; now: number; act: Act; busy: boolean }) {
  const bono = state.bono;
  // «Nueva predicción» esconde el resultado que hay en pantalla.
  const [hidden, setHidden] = useState<number | null>(null);
  const showForm = bono.estado === "nada" || (bono.estado === "resultado" && hidden === bono.id);
  const id = bono.id ?? 0;

  return (
    <section className={cardClass}>
      <CardTitle icon={<Timer size={18} />}>¿Cuánto paga el bono?</CardTitle>

      {showForm ? (
        <BonusForm
          act={act}
          busy={busy}
          defaultPrize={state.bono.estado !== "nada" && state.bono.premio ? state.bono.premio : state.premioBono}
        />
      ) : (
        <div className="grid gap-4">
          <div>
            <p className="text-lg font-bold leading-snug">{bono.titulo}</p>
            {bono.slot && (
              <p className="mt-0.5 text-sm text-[#8a94a8]">
                {bono.slot.nombre}
                {bono.slot.proveedor ? ` · ${bono.slot.proveedor}` : ""}
                {bono.slot.apuesta ? ` · ${fmtEur(bono.slot.apuesta)} €` : ""}
              </p>
            )}
          </div>

          {bono.estado === "abierta" && (
            <div className="rounded-xl border border-[#1c2433] bg-[#0b1019] py-4 text-center">
              <div className="text-xs font-semibold uppercase tracking-wide text-[#8a94a8]">
                {bono.terminaEn ? "Se cierra en" : "Votación abierta"}
              </div>
              <div className="text-5xl font-extrabold tabular-nums text-[#ffb020]">
                {bono.terminaEn ? clock(bono.terminaEn - now) : "Sin tiempo"}
              </div>
            </div>
          )}
          {bono.estado === "cerrada" && (
            <p className="rounded-xl border border-[#1c2433] bg-[#0b1019] px-3 py-2 text-sm font-semibold text-[#c3cbda]">
              Votación cerrada. Falta el resultado.
            </p>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Stat label="Participantes" value={fmt(bono.participantes ?? 0)} />
            <Stat label="Media del chat" value={bono.mediana == null ? "-" : `${fmtEur(bono.mediana)} €`} />
          </div>

          {bono.estado === "resultado" ? (
            <div className="grid gap-3">
              <div className="rounded-xl border border-[#ffb020]/40 bg-[#ffb020]/5 p-3">
                <div className="text-xs font-semibold uppercase tracking-wide text-[#8a94a8]">
                  Ha pagado {fmtEur(bono.resultado ?? 0)} €
                </div>
                <div className="text-xl font-extrabold">
                  {bono.ganador ? `Gana ${bono.ganador.nombre} con ${fmtEur(bono.ganador.numero)} €` : "Sin ganador"}
                </div>
              </div>
              {(bono.cercanos ?? []).length > 0 && (
                <ol className="grid gap-1">
                  {(bono.cercanos ?? []).map((vote, index) => (
                    <li key={`${vote.nombre}-${index}`} className="flex justify-between rounded-lg bg-[#0b1019] px-3 py-1.5 text-sm">
                      <span className="truncate">
                        {index + 1}. {vote.nombre}
                      </span>
                      <b>{fmtEur(vote.numero)} €</b>
                    </li>
                  ))}
                </ol>
              )}
              <Btn kind="gold" onClick={() => setHidden(bono.id ?? null)}>
                Nueva predicción
              </Btn>
            </div>
          ) : (
            <>
              {(bono.ultimos ?? []).length > 0 && (
                <div>
                  <span className={labelClass}>Últimos votos</span>
                  <ul className="grid gap-1">
                    {(bono.ultimos ?? []).slice(0, 8).map((vote) => {
                      const origen = ORIGEN[vote.origen] ?? ORIGEN.web;
                      return (
                        <li key={vote.id} className="flex items-center gap-2 rounded-lg bg-[#0b1019] px-3 py-1.5 text-sm">
                          <span
                            className="rounded-md border border-[#243045] px-1.5 py-0.5 text-[10px] font-extrabold uppercase"
                            style={{ color: origen.color }}
                          >
                            {origen.texto}
                          </span>
                          <span className="min-w-0 flex-1 truncate">{vote.nombre}</span>
                          <b>{fmtEur(vote.numero)} €</b>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}

              {bono.estado === "cerrada" && <BonusResultForm id={id} act={act} busy={busy} />}

              <div className="grid gap-2 sm:grid-cols-2">
                {bono.estado === "abierta" && (
                  <Btn kind="gold" disabled={busy} onClick={() => act("cerrar-bono", { id }, "Votación cerrada")}>
                    Cerrar ya
                  </Btn>
                )}
                <ConfirmBtn
                  question="¿Anular esta predicción? No ganará nadie."
                  yes="Sí, anular"
                  disabled={busy}
                  onConfirm={() => act("anular-bono", { id }, "Predicción anulada")}
                >
                  Anular
                </ConfirmBtn>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

// ───────────── Predicción con puntos ─────────────

function ClassicItem({
  p,
  now,
  act,
  busy,
  onHide,
}: {
  p: DirectoClassic;
  now: number;
  act: Act;
  busy: boolean;
  onHide: () => void;
}) {
  return (
    <div className="grid gap-3 rounded-xl border border-[#1c2433] bg-[#0b1019] p-3">
      <div className="flex items-start justify-between gap-3">
        <p className="font-bold leading-snug">{p.titulo}</p>
        <span className="shrink-0 rounded-md border border-[#243045] px-2 py-0.5 text-[11px] font-extrabold uppercase text-[#c3cbda]">
          {p.estado === "abierta" ? (p.terminaEn ? clock(p.terminaEn - now) : "Abierta") : p.estado === "cerrada" ? "Cerrada" : "Resultado"}
        </span>
      </div>

      <ul className="grid gap-1.5">
        {p.opciones.map((option) => {
          const percent = p.total > 0 ? Math.round((option.puntos / p.total) * 100) : 0;
          const winner = p.ganadora === option.letra;
          return (
            <li key={option.letra} className="relative overflow-hidden rounded-lg border border-[#1c2433] bg-[#111723]">
              <div
                className={`absolute inset-y-0 left-0 ${winner ? "bg-[#ffb020]/25" : "bg-[#ffb020]/10"}`}
                style={{ width: `${percent}%` }}
              />
              <div className="relative flex items-center gap-2 px-2.5 py-2 text-sm">
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md text-xs font-black ${winner ? "bg-[#ffb020] text-[#1a1205]" : "bg-[#243045]"}`}>
                  {option.letra}
                </span>
                <span className="min-w-0 flex-1 truncate font-semibold">{option.texto}</span>
                <span className="shrink-0 tabular-nums text-[#c3cbda]">
                  {percent}% · {fmt(option.puntos)}
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <p className="text-sm text-[#8a94a8]">
        {fmt(p.participantes)} {p.participantes === 1 ? "participante" : "participantes"} · {fmt(p.total)} pts en total
      </p>

      {p.estado === "resultado" ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-bold">
            {p.ganadora ? `Ha ganado la ${p.ganadora}` : "Terminada"}
            {p.devuelta ? " · se devolvieron los puntos" : ""}
          </p>
          <Btn onClick={onHide}>Ocultar</Btn>
        </div>
      ) : (
        <div className="grid gap-2">
          {p.estado === "cerrada" && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {p.opciones.map((option) => (
                <ConfirmBtn
                  key={option.letra}
                  kind="gold"
                  disabled={busy}
                  question={`¿Seguro que gana ${option.letra}? Se reparten ${fmt(p.total)} pts`}
                  yes={`Sí, gana ${option.letra}`}
                  onConfirm={() => act("ganadora-apuesta", { id: p.id, opcion: option.letra }, `Gana la ${option.letra}`)}
                >
                  Gana {option.letra}
                </ConfirmBtn>
              ))}
            </div>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {p.estado === "abierta" && (
              <Btn kind="gold" disabled={busy} onClick={() => act("cerrar-apuesta", { id: p.id }, "Apuestas cerradas")}>
                Cerrar apuestas
              </Btn>
            )}
            <ConfirmBtn
              question="¿Anular esta predicción? Se devuelven los puntos a todos."
              yes="Sí, anular"
              disabled={busy}
              onConfirm={() => act("anular-apuesta", { id: p.id }, "Predicción anulada")}
            >
              Anular (devuelve puntos)
            </ConfirmBtn>
          </div>
        </div>
      )}
    </div>
  );
}

function ClassicForm({
  templates,
  act,
  busy,
  initial = null,
}: {
  templates: DirectoTemplate[];
  act: Act;
  busy: boolean;
  /** Relleno con la última (botón «Repetir la última»): solo hay que cambiar el título. */
  initial?: DirectoLastClassic | null;
}) {
  const [title, setTitle] = useState(initial?.titulo ?? "");
  const [options, setOptions] = useState<string[]>(initial ? initial.opciones.slice(0, 6) : ["", ""]);
  // Por defecto 60 s, como el «¿cuánto paga?» (también al repetir la última). null = se cierra a mano.
  const [seconds, setSeconds] = useState<number | null>(60);
  const titleRef = useRef<HTMLInputElement>(null);
  // Al repetir, el foco va al título con el texto seleccionado: se escribe la slot nueva y Enter.
  useEffect(() => {
    if (!initial) return;
    titleRef.current?.focus();
    titleRef.current?.select();
  }, [initial]);
  const [templateId, setTemplateId] = useState<number | null>(null);

  const clean = options.map((option) => option.trim());
  const valid =
    title.trim().length >= 3 &&
    clean.every((option) => option.length > 0) &&
    new Set(clean.map((option) => option.toLowerCase())).size === clean.length;

  const submit = async () => {
    if (busy || !valid) return;
    const opened = await act(
      "abrir-apuesta",
      { titulo: title.trim(), opciones: clean, segundos: seconds, ...(templateId ? { plantillaId: templateId } : {}) },
      "Predicción abierta"
    );
    if (opened) {
      setTitle("");
      setOptions(["", ""]);
      setTemplateId(null);
    }
  };

  const applyTemplate = (id: number | null) => {
    setTemplateId(id);
    const template = templates.find((item) => item.id === id);
    if (template) {
      setTitle(template.titulo);
      setOptions(template.opciones.slice(0, 6));
    }
  };

  return (
    <div className="grid gap-4">
      {templates.length > 0 && (
        <div>
          <label className={labelClass} htmlFor="apuesta-plantilla">
            Plantilla
          </label>
          <select
            id="apuesta-plantilla"
            className={inputClass}
            value={templateId ?? ""}
            onChange={(e) => applyTemplate(e.target.value ? Number(e.target.value) : null)}
          >
            <option value="">Sin plantilla</option>
            {templates.map((template) => (
              <option key={template.id} value={template.id}>
                {template.titulo}
              </option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label className={labelClass} htmlFor="apuesta-titulo">
          Título
        </label>
        <input
          id="apuesta-titulo"
          ref={titleRef}
          className={inputClass}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="¿Cuánto sacamos en el bonus hunt?"
          maxLength={200}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div>
        <span className={labelClass}>Opciones (de 2 a 6)</span>
        <div className="grid gap-2">
          {options.map((option, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="grid h-11 w-9 shrink-0 place-items-center rounded-xl bg-[#243045] text-sm font-black">
                {String.fromCharCode(65 + index)}
              </span>
              <input
                className={inputClass}
                aria-label={`Opción ${String.fromCharCode(65 + index)}`}
                maxLength={40}
                value={option}
                onChange={(e) => setOptions(options.map((current, i) => (i === index ? e.target.value : current)))}
              />
              {options.length > 2 && (
                <button
                  type="button"
                  aria-label={`Quitar la opción ${String.fromCharCode(65 + index)}`}
                  className="p-2 text-[#8a94a8] hover:text-white"
                  onClick={() => setOptions(options.filter((_, i) => i !== index))}
                >
                  <X size={18} />
                </button>
              )}
            </div>
          ))}
          {options.length < 6 && (
            <Btn className="justify-self-start" onClick={() => setOptions([...options, ""])}>
              <span className="flex items-center gap-1.5">
                <Plus size={16} /> Añadir opción
              </span>
            </Btn>
          )}
        </div>
      </div>
      <div>
        <span className={labelClass}>Tiempo para apostar</span>
        <Pills
          value={seconds}
          onChange={setSeconds}
          options={[
            { value: 30, label: "30 s" },
            { value: 60, label: "60 s" },
            { value: 90, label: "90 s" },
            { value: 120, label: "2 min" },
            { value: null, label: "Hasta que se cierre" },
          ]}
        />
      </div>
      <Btn
        kind="gold"
        className="min-h-14 text-base"
        disabled={busy || !valid}
        onClick={() => void submit()}
      >
        Abrir
      </Btn>
    </div>
  );
}

function ClassicCard({ state, now, act, busy }: { state: DirectoState; now: number; act: Act; busy: boolean }) {
  const [hidden, setHidden] = useState<number[]>([]);
  const [adding, setAdding] = useState(false);
  // «Repetir la última»: el formulario sale relleno con la última que se abrió.
  const [prefill, setPrefill] = useState<DirectoLastClassic | null>(null);
  const items = state.apuestas.filter((p) => !(p.estado === "resultado" && hidden.includes(p.id)));
  const showForm = items.length === 0 || adding;

  return (
    <section className={cardClass}>
      <CardTitle icon={<Coins size={18} />}>Predicción con puntos</CardTitle>
      <div className="grid gap-4">
        {items.map((p) => (
          <ClassicItem key={p.id} p={p} now={now} act={act} busy={busy} onHide={() => setHidden([...hidden, p.id])} />
        ))}
        {showForm ? (
          <>
            {state.ultima && !prefill && (
              <Btn className="justify-self-start" onClick={() => setPrefill(state.ultima)}>
                <span className="flex items-center gap-1.5">
                  <RotateCcw size={16} /> Repetir la última
                </span>
              </Btn>
            )}
            <ClassicForm
              key={prefill ? `prefill-${prefill.titulo}` : "nueva"}
              templates={state.plantillas}
              initial={prefill}
              busy={busy}
              act={async (path, body, done) => {
                const ok = await act(path, body, done);
                if (ok) {
                  setAdding(false);
                  setPrefill(null);
                }
                return ok;
              }}
            />
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            <Btn className="justify-self-start" onClick={() => setAdding(true)}>
              <span className="flex items-center gap-1.5">
                <Plus size={16} /> Abrir otra
              </span>
            </Btn>
            {state.ultima && (
              <Btn
                className="justify-self-start"
                onClick={() => {
                  setPrefill(state.ultima);
                  setAdding(true);
                }}
              >
                <span className="flex items-center gap-1.5">
                  <RotateCcw size={16} /> Repetir la última
                </span>
              </Btn>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// ───────────── Lluvias ─────────────

function RainCard({ state, act, busy, admin }: { state: DirectoState; act: Act; busy: boolean; admin: boolean }) {
  const [text, setText] = useState("");
  const custom = /^\d{1,4}$/.test(text.trim()) ? Number(text.trim()) : null;
  const customOk = custom !== null && custom >= LLUVIA_MIN && custom <= LLUVIA_MAX;
  // El admin (MateoZ) puede lanzarlas también sin directo; los mods, no.
  const off = !state.directo.on && !admin;
  const left = Math.max(state.lluvias.tope - state.lluvias.dadoHoy, 0);
  const give = (puntos: number) => act("lluvia", { puntos }, `Lluvia de ${fmt(puntos)} pts lanzada`);

  return (
    <section className={cardClass}>
      <CardTitle icon={<CloudRain size={18} />}>Lluvias</CardTitle>
      <div className="grid gap-3">
        <div className="grid grid-cols-4 gap-2">
          {LLUVIA_BOTONES.map((points) => (
            <Btn key={points} kind="gold" className="px-0 text-base" disabled={busy || off || left < 1} onClick={() => give(points)}>
              {fmt(points)}
            </Btn>
          ))}
        </div>
        <div className="flex gap-2">
          <input
            className={inputClass}
            inputMode="numeric"
            aria-label="Otra cantidad"
            placeholder={`Otra cantidad (${LLUVIA_MIN} a ${fmt(LLUVIA_MAX)})`}
            value={text}
            onChange={(e) => setText(e.target.value.replace(/[^\d]/g, "").slice(0, 4))}
          />
          <Btn
            disabled={busy || off || left < 1 || !customOk}
            onClick={async () => {
              if (custom !== null && (await give(custom))) setText("");
            }}
          >
            Dar
          </Btn>
        </div>
        <p className="text-sm text-[#8a94a8]">
          Hoy: <b className="text-[#e9edf5]">{fmt(state.lluvias.dadoHoy)}</b> / {fmt(state.lluvias.tope)} por persona
          {off
            ? " · Sin directo no se pueden lanzar"
            : left < 1
              ? " · Tope diario alcanzado"
              : !state.directo.on
                ? " · Sin directo: solo sale la animación, no cobra nadie"
                : ""}
        </p>
      </div>
    </section>
  );
}

// ───────────── título del directo ─────────────

type TitlePlatform = "twitch" | "kick";
const TITLE_PLATFORMS: TitlePlatform[] = ["twitch", "kick"];
const TITLE_NAMES: Record<TitlePlatform, string> = { twitch: "Twitch", kick: "Kick" };
/** Los 5 últimos títulos usados en este equipo. */
const RECENT_TITLES_KEY = "directo:ultimos-titulos";
const RECENT_TITLES_MAX = 5;

function readRecentTitles(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_TITLES_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((item): item is string => typeof item === "string").slice(0, RECENT_TITLES_MAX) : [];
  } catch {
    return [];
  }
}

function TitleCard() {
  const [info, setInfo] = useState<Record<TitlePlatform, PlatformTitle> | null>(null);
  const [titulo, setTitulo] = useState("");
  const [categoria, setCategoria] = useState("");
  const [sending, setSending] = useState(false);
  const [resultados, setResultados] = useState<Record<TitlePlatform, TitleResult> | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const edited = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const emojiBox = useRef<HTMLDivElement>(null);
  const [emojisOpen, setEmojisOpen] = useState(false);
  // Sugerencias: se recalculan 300 ms después de dejar de escribir; el botón de recargar cambia la mezcla.
  const [seed, setSeed] = useState(() => Date.now() % 100000);
  const [ideasFor, setIdeasFor] = useState("");
  const ideas = suggestTitles(ideasFor, seed);

  useEffect(() => {
    const timer = setTimeout(() => setIdeasFor(edited.current ? titulo : ""), 300);
    return () => clearTimeout(timer);
  }, [titulo]);

  // El panel de emojis se cierra al hacer clic fuera.
  useEffect(() => {
    if (!emojisOpen) return;
    const onDown = (event: MouseEvent) => {
      if (emojiBox.current && !emojiBox.current.contains(event.target as Node)) setEmojisOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [emojisOpen]);

  const addEmoji = (emoji: string) => {
    const input = inputRef.current;
    const next = insertEmoji(titulo, emoji, input?.selectionStart ?? null, input?.selectionEnd ?? null);
    if (!next) return void toast.error(`No cabe: el título no puede pasar de ${TITULO_DIRECTO_MAX} caracteres`);
    edited.current = true;
    setTitulo(next.text);
    // El cursor se queda justo después del emoji, para meter varios seguidos.
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(next.cursor, next.cursor);
    });
  };

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/directo/titulo", { cache: "no-store" });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) return;
      const next = data.plataformas as Record<TitlePlatform, PlatformTitle>;
      setInfo(next);
      // Se precarga el de Twitch (o el de Kick, si Twitch no lo da) mientras no se haya escrito nada.
      if (!edited.current) setTitulo(next.twitch.titulo ?? next.kick.titulo ?? "");
    } catch {
      // Sin conexión: el bloque se queda como está.
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => {
      setRecent(readRecentTitles());
      load();
    }, 0);
    return () => clearTimeout(first);
  }, [load]);

  const clean = titulo.replace(/\s+/g, " ").trim();
  const tooLong = clean.length > TITULO_DIRECTO_MAX;

  const submit = async () => {
    if (!clean || tooLong || sending) return;
    setSending(true);
    setResultados(null);
    try {
      const response = await fetch("/api/directo/titulo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ titulo: clean, categoria: categoria || null }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok || !data?.success) {
        toast.error(data?.error ?? "No se ha podido cambiar el título");
        return;
      }
      const result = data.resultados as Record<TitlePlatform, TitleResult>;
      setResultados(result);
      const okCount = TITLE_PLATFORMS.filter((platform) => result[platform].ok).length;
      if (okCount === 2) toast.success("Título cambiado en Twitch y Kick");
      else if (okCount === 1) toast.warning("Solo se ha cambiado en una plataforma");
      else toast.error("No se ha cambiado en ninguna plataforma");
      if (okCount > 0) {
        const next = [clean, ...readRecentTitles().filter((item) => item !== clean)].slice(0, RECENT_TITLES_MAX);
        try {
          localStorage.setItem(RECENT_TITLES_KEY, JSON.stringify(next));
        } catch {
          // Sin localStorage no se recuerdan, nada más.
        }
        setRecent(next);
        edited.current = false;
        load();
      }
    } catch {
      toast.error("Sin conexión. No se ha enviado.");
    } finally {
      setSending(false);
    }
  };

  const reconnect = info ? TITLE_PLATFORMS.filter((platform) => info[platform].conectado && !info[platform].permiso) : [];
  const readErrors = info
    ? TITLE_PLATFORMS.filter((platform) => !reconnect.includes(platform) && info[platform].error).map((platform) => info[platform].error!)
    : [];
  const differ = info && info.twitch.titulo !== null && info.kick.titulo !== null && info.twitch.titulo !== info.kick.titulo;

  return (
    <section className={`${cardClass} mb-4`}>
      <CardTitle icon={<Type size={18} />}>Título del directo</CardTitle>
      <div className="grid gap-3">
        {reconnect.length > 0 && (
          <p className="rounded-xl border border-[#4a3a1a] bg-[#1d1709] px-3 py-2 text-sm text-[#ffd27a]">
            Vuelve a conectar {reconnect.map((platform) => TITLE_NAMES[platform]).join(" y ")} en{" "}
            <Link href="/connections" className="font-bold underline underline-offset-2">
              Conexiones
            </Link>{" "}
            para poder cambiar el título.
          </p>
        )}
        {readErrors.map((text) => (
          <p key={text} className="text-sm text-[#ff8f9c]">
            {text}
          </p>
        ))}
        <div>
          <label className={labelClass} htmlFor="titulo-directo">
            Título
          </label>
          <div className="relative flex gap-2" ref={emojiBox}>
            <input
              id="titulo-directo"
              ref={inputRef}
              className={inputClass}
              value={titulo}
              maxLength={TITULO_DIRECTO_MAX + 20}
              placeholder={info ? "Escribe el título del directo" : "Cargando el título actual…"}
              onChange={(e) => {
                edited.current = true;
                setTitulo(e.target.value);
              }}
              onKeyDown={(e) => e.key === "Enter" && submit()}
            />
            <button
              type="button"
              aria-label="Emojis"
              aria-expanded={emojisOpen}
              onClick={() => setEmojisOpen((open) => !open)}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                emojisOpen ? "border-[#ffb020] text-[#ffb020]" : "border-[#243045] bg-[#161d2b] text-[#c3cbda] hover:border-[#3a4a66]"
              }`}
            >
              <Smile size={18} />
            </button>
            {emojisOpen && (
              <div className="absolute right-0 top-12 z-20 grid w-72 grid-cols-8 gap-1 rounded-xl border border-[#243045] bg-[#0b1019] p-2 shadow-xl">
                {TITLE_EMOJIS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    // mousedown sin perder el foco del campo: así se sabe dónde está el cursor.
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => addEmoji(emoji)}
                    className="flex h-8 items-center justify-center rounded-lg text-lg hover:bg-[#161d2b]"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-1 flex justify-between gap-3 text-xs text-[#8a94a8]">
            <span>
              {info?.twitch.categoria || info?.kick.categoria
                ? `Categoría ahora: ${[info?.twitch.categoria && `Twitch ${info.twitch.categoria}`, info?.kick.categoria && `Kick ${info.kick.categoria}`]
                    .filter(Boolean)
                    .join(" · ")}`
                : ""}
            </span>
            <span className={`tabular-nums ${tooLong ? "text-[#ff8f9c]" : ""}`}>
              {clean.length}/{TITULO_DIRECTO_MAX}
            </span>
          </div>
          {info?.kick.nota && (
            <p className="mt-1 text-xs text-[#8a94a8]">
              <b className="text-[#53fc18]">Kick:</b> {info.kick.nota}
              {info.kick.ultimo ? ` · último puesto desde aquí: ${info.kick.ultimo}` : ""}
            </p>
          )}
          {differ && (
            <div className="mt-2 grid gap-0.5 text-xs text-[#8a94a8]">
              <span>
                <b className="text-[#a970ff]">Twitch:</b> {info!.twitch.titulo}
              </span>
              <span>
                <b className="text-[#53fc18]">Kick:</b> {info!.kick.titulo}
              </span>
            </div>
          )}
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className={labelClass.replace("mb-1.5 ", "")}>Títulos sugeridos</span>
            <button
              type="button"
              aria-label="Otras sugerencias"
              onClick={() => setSeed((value) => value + 1)}
              title="Otras sugerencias"
              className="rounded-lg px-2 py-1 text-sm text-[#8a94a8] hover:text-white"
            >
              <RefreshCw size={16} />
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {ideas.map((idea) => (
              <button
                key={idea}
                type="button"
                title={idea}
                onClick={() => {
                  edited.current = true;
                  setTitulo(idea);
                }}
                className="max-w-full truncate rounded-lg border border-[#3a2f14] bg-[#1a1509] px-3 py-1.5 text-left text-xs text-[#ffd27a] hover:border-[#ffb020] sm:max-w-[20rem]"
              >
                {idea}
              </button>
            ))}
          </div>
        </div>
        {recent.length > 0 && (
          <div>
            <span className={labelClass}>Últimos usados</span>
            <div className="flex flex-wrap gap-2">
              {recent.map((item) => (
                <button
                  key={item}
                  type="button"
                  title={item}
                  onClick={() => {
                    edited.current = true;
                    setTitulo(item);
                  }}
                  className="max-w-full truncate rounded-lg border border-[#243045] bg-[#161d2b] px-3 py-1.5 text-left text-xs text-[#c3cbda] hover:border-[#3a4a66] sm:max-w-[16rem]"
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <div>
            <label className={labelClass} htmlFor="categoria-directo">
              Categoría
            </label>
            <select
              id="categoria-directo"
              className={inputClass}
              value={categoria}
              onChange={(e) => setCategoria(e.target.value)}
            >
              <option value="">No cambiar</option>
              {TITULO_CATEGORIAS.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>
          <Btn kind="gold" className="self-end" disabled={sending || !clean || tooLong} onClick={submit}>
            {sending ? "Cambiando…" : "Cambiar en Twitch y Kick"}
          </Btn>
        </div>
        {resultados && (
          <ul className="grid gap-1 text-sm">
            {TITLE_PLATFORMS.map((platform) => {
              const result = resultados[platform];
              return (
                <li key={platform} className={result.ok ? "text-[#4ade80]" : "text-[#ff8f9c]"}>
                  <b>{TITLE_NAMES[platform]}:</b> {result.ok ? "✓ Cambiado" : `✗ ${result.error ?? "No se ha podido cambiar"}`}
                  {result.aviso && <span className="block text-xs text-[#ffd27a]">{result.aviso}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

// ───────────── página ─────────────

export default function DirectoPanel({ yo }: { yo: Yo }) {
  const router = useRouter();
  const [state, setState] = useState<DirectoState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Hora del servidor menos la de este equipo, para que las cuentas atrás cuadren.
  const [skew, setSkew] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const busyRef = useRef(false);

  const apply = useCallback((next: DirectoState) => {
    setState(next);
    setSkew(next.ahora * 1000 - Date.now());
    setError("");
  }, []);

  const load = useCallback(async () => {
    // Mientras se envía una acción no se pisa su respuesta con una lectura anterior.
    if (busyRef.current || document.hidden) return;
    try {
      const response = await fetch("/api/directo/estado", { cache: "no-store" });
      if (response.status === 401) {
        router.replace("/login");
        return;
      }
      const data = await response.json();
      if (!response.ok || !data?.success) throw new Error(data?.error ?? "Error");
      if (!busyRef.current) apply(data.estado as DirectoState);
    } catch {
      setError("Sin conexión con el panel. Reintentando…");
    }
  }, [apply, router]);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const poll = setInterval(load, POLL_MS);
    const clockTimer = setInterval(() => setTick(Date.now()), 250);
    const onVisible = () => !document.hidden && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(first);
      clearInterval(poll);
      clearInterval(clockTimer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const act: Act = useCallback(
    async (path, body, done) => {
      if (busyRef.current) return false;
      busyRef.current = true;
      setBusy(true);
      try {
        const response = await fetch(`/api/directo/${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (response.status === 401) {
          router.replace("/login");
          return false;
        }
        const data = await response.json().catch(() => null);
        if (!response.ok || !data?.success) {
          toast.error(data?.error ?? "No se ha podido hacer");
          return false;
        }
        if (data.estado) apply(data.estado as DirectoState);
        toast.success(data.ya ? "Ya estaba hecho" : (done ?? "Hecho"));
        return true;
      } catch {
        toast.error("Sin conexión. No se ha enviado.");
        return false;
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [apply, router]
  );

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => null);
    router.replace("/login");
    router.refresh();
  };

  const now = (tick + skew) / 1000;

  return (
    <div className="mx-auto max-w-5xl px-3 pb-10 pt-4 sm:px-5">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide ${
              state?.directo.on ? "border-[#1f6b3a] bg-[#0f2318] text-[#4ade80]" : "border-[#243045] bg-[#111723] text-[#8a94a8]"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${state?.directo.on ? "bg-[#4ade80]" : "bg-[#5d6880]"}`} />
            {state?.directo.on ? "En directo" : "Sin directo"}
          </span>
          {state?.directo.on && (
            <span className="text-xs text-[#8a94a8]">
              {[state.directo.kick && "Kick", state.directo.twitch && "Twitch"].filter(Boolean).join(" · ")}
            </span>
          )}
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span>
            <b>{yo.usuario}</b> <span className="text-[#8a94a8]">· {yo.rol === "admin" ? "Admin" : "Mod"}</span>
          </span>
          {yo.rol === "admin" && (
            <Link href="/" className="text-[#8a94a8] underline-offset-2 hover:text-white hover:underline">
              Panel
            </Link>
          )}
          <button type="button" aria-label="Cerrar sesión" className="p-2 text-[#8a94a8] hover:text-white" onClick={logout}>
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {error && (
        <p className="mb-4 rounded-xl border border-[#243045] bg-[#111723] px-3 py-2 text-sm text-[#c3cbda]" role="status">
          {error}
        </p>
      )}

      {!state ? (
        <p className="py-16 text-center text-[#8a94a8]">Cargando…</p>
      ) : (
        <>
          {/* Título y lluvias: solo MateoZ. Un mod solo lleva las predicciones. */}
          {yo.rol === "admin" && <TitleCard />}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <BonusCard state={state} now={now} act={act} busy={busy} />
            <div className="grid gap-4">
              <ClassicCard state={state} now={now} act={act} busy={busy} />
              {yo.rol === "admin" && <RainCard state={state} act={act} busy={busy} admin />}
            </div>
          </div>

          <section className={`${cardClass} mt-4`}>
            <h2 className="mb-3 text-base font-extrabold">Últimas acciones</h2>
            {state.acciones.length === 0 ? (
              <p className="text-sm text-[#8a94a8]">Todavía no hay ninguna.</p>
            ) : (
              <ul className="grid gap-1.5 text-sm">
                {state.acciones.map((action) => (
                  <li key={action.id} className="flex justify-between gap-3">
                    <span className="min-w-0">
                      <b>{action.quien}</b> {actionText(action)}
                    </span>
                    <span className="shrink-0 tabular-nums text-[#8a94a8]">{fmtTime(action.creadoEn)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
