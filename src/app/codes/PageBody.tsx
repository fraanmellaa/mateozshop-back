"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { CodeRow, CodeTarget } from "../utils/codes";
import { readCodesFile, splitCodes } from "./readCodesFile";

const targetKey = (t: { type: string; id: number }) => `${t.type}:${t.id}`;

/** Filas por página en la tabla de códigos. */
const PAGE_SIZE = 50;

function formatDate(ts: number | null) {
  if (!ts) return "";
  return new Date(ts * 1000).toLocaleString("es-ES", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Madrid",
  });
}

function UploadCodes({ targets }: { targets: CodeTarget[] }) {
  const router = useRouter();
  const openTargets = targets.filter((t) => !t.closed);
  const [target, setTarget] = useState(openTargets[0] ? targetKey(openTargets[0]) : "");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  const codes = useMemo(() => Array.from(new Set(splitCodes(text))), [text]);
  const selected = openTargets.find((t) => targetKey(t) === target);

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const found = await readCodesFile(file);
      if (!found.length) {
        toast.error("No he encontrado códigos en el archivo");
        return;
      }
      setText((prev) => [prev.trim(), ...found].filter(Boolean).join("\n"));
      toast.success(`${found.length} códigos leídos de ${file.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo leer el archivo");
    }
  };

  const save = async () => {
    if (!selected || codes.length === 0) return;
    setSaving(true);
    try {
      const res = await fetch("/api/admin/codes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: selected.type, id: selected.id, codes }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        toast.error(data?.error ?? "No se pudieron guardar los códigos");
        return;
      }
      toast.success(
        `Añadidos ${data.added}` +
          (data.skipped ? ` · ${data.skipped} ya estaban cargados y no se repiten` : "") +
          ` · quedan ${data.available} por entregar`
      );
      setText("");
      router.refresh();
    } catch {
      toast.error("Error de conexión");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md border p-4">
      <h2 className="text-lg font-semibold">Subir códigos</h2>
      <p className="text-sm text-muted-foreground">
        Se entregan solos: el ganador de la puja o del sorteo recibe el primero libre por email y queda
        marcado como usado. Los repetidos o ya cargados en otro premio se descartan.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="codes-target">Premio o sorteo</Label>
          <select
            id="codes-target"
            className="h-9 w-full rounded-md border bg-transparent px-3 text-sm"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
          >
            {openTargets.length === 0 && (
              <option value="" className="bg-background">
                No hay premios ni sorteos abiertos
              </option>
            )}
            {openTargets.map((t) => (
              <option key={targetKey(t)} value={targetKey(t)} className="bg-background">
                {t.type === "product" ? "Tienda" : "Sorteo"} · {t.name} ({t.available} libres)
              </option>
            ))}
          </select>
          {selected?.manualDelivery && (
            <p className="text-xs text-yellow-400">
              Este premio se entrega ahora por mensaje privado: al subir códigos pasa a entregarse solo por email.
            </p>
          )}
        </div>
        <div className="space-y-2">
          <Label htmlFor="codes-file">Archivo (.xlsx, .csv o .txt)</Label>
          <Input
            id="codes-file"
            type="file"
            accept=".xlsx,.csv,.txt"
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor="codes-text">Códigos (uno por línea)</Label>
        <Textarea
          id="codes-text"
          rows={5}
          className="font-mono text-xs"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <Button onClick={save} disabled={saving || !selected || codes.length === 0}>
        {saving ? "Guardando…" : `Añadir ${codes.length} códigos`}
      </Button>
    </div>
  );
}

export default function PageBody({ rows, targets }: { rows: CodeRow[]; targets: CodeTarget[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);

  const markUsed = async (r: CodeRow) => {
    if (busy) return;
    if (!confirm(`¿Marcar como usado el código ${r.code} de «${r.targetName}»? Ya no se entregará solo.`)) return;
    setBusy(r.code);
    try {
      const res = await fetch("/api/admin/codes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: r.targetType, id: r.targetId, code: r.code }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) toast.error(data?.error ?? "No se pudo marcar");
      else {
        toast.success("Marcado como usado");
        router.refresh();
      }
    } catch {
      toast.error("Error de conexión");
    } finally {
      setBusy(null);
    }
  };

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<"all" | "available" | "used">("all");
  const [target, setTarget] = useState("all");
  const [page, setPage] = useState(1);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) =>
        (status === "all" || r.status === status) &&
        (target === "all" || targetKey({ type: r.targetType, id: r.targetId }) === target) &&
        (!q ||
          r.code.toLowerCase().includes(q) ||
          r.targetName.toLowerCase().includes(q) ||
          (r.username ?? "").toLowerCase().includes(q))
    );
  }, [rows, query, status, target]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const totals = useMemo(
    () => ({
      available: rows.filter((r) => r.status === "available").length,
      used: rows.filter((r) => r.status === "used").length,
    }),
    [rows]
  );

  return (
    <div className="space-y-6">
      <UploadCodes targets={targets} />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold">
            Todos los códigos · {totals.available} libres · {totals.used} entregados
          </h2>
          <Input
            placeholder="Buscar código, premio o usuario"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
            className="w-64"
          />
          <select
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as typeof status);
              setPage(1);
            }}
          >
            <option value="all" className="bg-background">Todos</option>
            <option value="available" className="bg-background">Libres</option>
            <option value="used" className="bg-background">Entregados</option>
          </select>
          <select
            className="h-9 rounded-md border bg-transparent px-3 text-sm"
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setPage(1);
            }}
          >
            <option value="all" className="bg-background">Todos los premios</option>
            {targets.map((t) => (
              <option key={targetKey(t)} value={targetKey(t)} className="bg-background">
                {t.type === "product" ? "Tienda" : "Sorteo"} · {t.name}
              </option>
            ))}
          </select>
        </div>

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead className="bg-muted/40 text-left">
              <tr>
                <th className="px-3 py-2">Código</th>
                <th className="px-3 py-2">Premio</th>
                <th className="px-3 py-2">Estado</th>
                <th className="px-3 py-2">Ganador</th>
                <th className="px-3 py-2">Fecha</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={`${r.targetType}:${r.targetId}:${r.code}`} className="border-t">
                  <td className={`px-3 py-1.5 font-mono text-xs ${r.status === "used" ? "opacity-60 line-through" : ""}`}>
                    {r.code}
                  </td>
                  <td className="px-3 py-1.5">
                    {r.targetType === "product" ? "Tienda" : "Sorteo"} · {r.targetName}
                  </td>
                  <td className="px-3 py-1.5">
                    {r.status === "used" ? (
                      <span className="rounded-full bg-gray-500/20 px-2 py-0.5 text-xs text-gray-300">Usado</span>
                    ) : r.targetType === "giveaway" ? (
                      <span className="rounded-full bg-blue-500/20 px-2 py-0.5 text-xs text-blue-300">Reservado</span>
                    ) : (
                      <span className="rounded-full bg-green-500/20 px-2 py-0.5 text-xs text-green-300">Libre</span>
                    )}
                  </td>
                  <td className="px-3 py-1.5">{r.username ?? (r.status === "used" ? "—" : "")}</td>
                  <td className="px-3 py-1.5">{formatDate(r.deliveredAt)}</td>
                  <td className="px-3 py-1.5 text-right">
                    {r.status === "available" && (
                      <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => markUsed(r)}>
                        {busy === r.code ? "Guardando..." : "Entregado a mano"}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                    No hay códigos
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {pageCount > 1 && (
          <div className="flex items-center justify-end gap-2">
            <Button variant="outline" size="sm" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>
              Anterior
            </Button>
            <span className="text-sm text-muted-foreground">
              Página {currentPage} de {pageCount}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
            >
              Siguiente
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
