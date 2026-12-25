"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { GoldenKnife, SkinResult } from "@/app/utils/lootBoxes/golden";

import { errorMessage, selectClass } from "./shared";

type Draft = { weight: string; strip_weight: string; units: string; is_active: boolean };

const toDraft = (k: GoldenKnife): Draft => ({
  weight: String(k.weight),
  strip_weight: String(k.strip_weight),
  units: String(k.units),
  is_active: k.is_active,
});

/** Número escrito en español o en inglés («0,0001» o «0.0001»). */
const num = (value: string) => Number(value.replace(",", "."));

/** Revisa peso, tira y unidades antes de mandarlos; devuelve el error o null. */
const draftError = (weight: string, strip: string, units: string) => {
  if (!(num(weight) > 0)) return "El peso tiene que ser un número mayor que 0.";
  const s = Number(strip);
  if (!Number.isInteger(s) || s < 1 || s > 100) return "La tira tiene que ser un número entero entre 1 y 100.";
  const u = Number(units);
  if (units.trim() === "" || !Number.isInteger(u) || u < 0) return "Las unidades tienen que ser un número entero de 0 en adelante.";
  return null;
};

const pct = (part: number, total: number) => {
  if (!(total > 0)) return "—";
  const p = (part / total) * 100;
  return `${p >= 1 ? p.toFixed(2) : p >= 0.01 ? p.toFixed(4) : p.toPrecision(2)} %`;
};

// «Dorados»: la lista de cuchillos que puede dar el dorado de las cajas.
export default function GoldenTab() {
  const [knives, setKnives] = useState<GoldenKnife[]>([]);
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [loading, setLoading] = useState(true);
  // Enseñar la probabilidad de cada cuchillo en la web (apagado por defecto).
  const [showChances, setShowChances] = useState(false);
  const [busy, setBusy] = useState(false);
  const [savingChances, setSavingChances] = useState(false);

  // Nuevo cuchillo
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SkinResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [form, setForm] = useState({ name: "", finish: "", wear: "", image: "", weight: "1", strip_weight: "10", units: "0" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/golden-knives");
      if (!response.ok) {
        toast.error(await errorMessage(response, "Error cargando los dorados"));
        return;
      }
      const list = (await response.json()).result as GoldenKnife[];
      setKnives(list);
      setDrafts(Object.fromEntries(list.map((k) => [k.id, toDraft(k)])));
    } catch {
      toast.error("Error de conexión");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetch("/api/admin/golden-knives/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => setShowChances(Boolean(body?.result?.showChances)))
      .catch(() => {});
  }, []);

  const toggleChances = async (show: boolean) => {
    setSavingChances(true);
    const response = await fetch("/api/admin/golden-knives/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ showChances: show }),
    }).catch(() => null);
    setSavingChances(false);
    if (!response?.ok) {
      toast.error("No se ha guardado");
      return;
    }
    setShowChances(show);
    toast.success(show ? "La web enseña las probabilidades" : "La web ya no enseña las probabilidades");
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const send = async (url: string, method: string, body?: unknown) => {
    setBusy(true);
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (!response.ok) {
        toast.error(await errorMessage(response, "No se ha guardado"));
        return false;
      }
      await load();
      return true;
    } catch {
      toast.error("Error de conexión");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    if (!query.trim()) return;
    setSearching(true);
    try {
      const response = await fetch(`/api/admin/golden-knives/search?q=${encodeURIComponent(query.trim())}`);
      if (!response.ok) {
        toast.error(await errorMessage(response, "No se ha podido buscar"));
        return;
      }
      const found = (await response.json()).result as SkinResult[];
      setResults(found);
      if (found.length === 0) toast.message("Sin resultados: prueba con el nombre en inglés (p. ej. «Karambit Doppler»).");
    } catch {
      toast.error("Error de conexión");
    } finally {
      setSearching(false);
    }
  };

  const pick = (skin: SkinResult) => {
    // Sin desgaste: no se enseña en ningún sitio (decisión de Mateo).
    setForm((f) => ({ ...f, name: skin.name, finish: skin.finish ?? "", wear: "", image: skin.image }));
    setResults([]);
  };

  const add = async () => {
    const invalid = draftError(form.weight, form.strip_weight, form.units);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    if (form.image.trim() && !/^https?:\/\//i.test(form.image.trim())) {
      toast.error("La URL de la imagen tiene que empezar por https://");
      return;
    }
    const ok = await send("/api/admin/golden-knives", "POST", {
      name: form.name,
      finish: form.finish,
      wear: form.wear,
      image: form.image,
      weight: num(form.weight),
      strip_weight: Number(form.strip_weight),
      units: Number(form.units),
      position: knives.length + 1,
    });
    if (ok) {
      toast.success("Cuchillo añadido");
      setForm({ name: "", finish: "", wear: "", image: "", weight: "1", strip_weight: "10", units: "0" });
      setQuery("");
    }
  };

  const save = async (k: GoldenKnife) => {
    const d = drafts[k.id] ?? toDraft(k);
    const invalid = draftError(d.weight, d.strip_weight, d.units);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    const ok = await send(`/api/admin/golden-knives/${k.id}`, "PUT", {
      weight: num(d.weight),
      strip_weight: Number(d.strip_weight),
      units: Number(d.units),
      is_active: d.is_active,
    });
    if (ok) toast.success("Guardado");
  };

  const remove = async (k: GoldenKnife) => {
    if (!confirm(`¿Quitar «${k.name}${k.finish ? ` | ${k.finish}` : ""}» de la lista?`)) return;
    if (await send(`/api/admin/golden-knives/${k.id}`, "DELETE")) toast.success("Quitado de la lista");
  };

  const totalWeight = knives.filter((k) => k.is_active).reduce((sum, k) => sum + k.weight, 0);
  const setDraft = (id: number, patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [id]: { ...all[id], ...patch } }));

  return (
    <div className="space-y-4">
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={showChances} disabled={savingChances} onChange={(e) => toggleChances(e.target.checked)} />
        Enseñar en la web la probabilidad de cada cuchillo (peso / suma de pesos)
      </label>

      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
        Cualquier cuchillo de la lista puede tocar; si toca uno que no tienes, hay que entregarlo (sale en
        Entregas marcado «Comprar»).
        <span className="block text-xs text-muted-foreground">
          El peso decide cuánto sale (tiene que ser mayor que 0, puede ser 0,0001). «Tira» es solo cuánto se ve en la
          animación (1–100). La web solo enseña las probabilidades si marcas la casilla de arriba. Para que un premio sea el dorado, márcalo como «Dorado» en
          la pestaña Cajas.
        </span>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-16" />
              <TableHead>Cuchillo</TableHead>
              <TableHead>Peso</TableHead>
              <TableHead>Sale</TableHead>
              <TableHead>Tira</TableHead>
              <TableHead>Unidades</TableHead>
              <TableHead>Activo</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {knives.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-20 text-center text-muted-foreground">
                  {loading ? "Cargando..." : "Aún no hay cuchillos (o falta aplicar la migración 0062)."}
                </TableCell>
              </TableRow>
            ) : (
              knives.map((k) => {
                const d = drafts[k.id] ?? toDraft(k);
                return (
                  <TableRow key={k.id} className={k.is_active ? "" : "opacity-50"}>
                    <TableCell>
                      {k.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={k.image} alt="" className="h-10 w-14 object-contain" />
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">
                        {k.name}
                        {k.finish ? ` | ${k.finish}` : ""}
                      </div>
                      <div className="text-xs text-muted-foreground">{k.wear ?? ""}</div>
                    </TableCell>
                    <TableCell>
                      <Input className="w-28" value={d.weight} onChange={(e) => setDraft(k.id, { weight: e.target.value })} />
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs">{k.is_active ? pct(k.weight, totalWeight) : "—"}</TableCell>
                    <TableCell>
                      <Input className="w-20" type="number" min={1} max={100} value={d.strip_weight} onChange={(e) => setDraft(k.id, { strip_weight: e.target.value })} />
                    </TableCell>
                    <TableCell>
                      <Input className="w-20" type="number" min={0} value={d.units} onChange={(e) => setDraft(k.id, { units: e.target.value })} />
                    </TableCell>
                    <TableCell>
                      <select
                        className={`${selectClass} w-20`}
                        value={d.is_active ? "1" : "0"}
                        onChange={(e) => setDraft(k.id, { is_active: e.target.value === "1" })}
                      >
                        <option value="1">Sí</option>
                        <option value="0">No</option>
                      </select>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      <Button size="sm" disabled={busy} onClick={() => save(k)}>
                        Guardar
                      </Button>{" "}
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => remove(k)}>
                        Quitar
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <div className="rounded-md border p-4">
        <p className="mb-3 text-sm font-medium">Añadir cuchillo</p>
        <div className="flex gap-2">
          <Input
            placeholder="Buscar imagen: «karambit doppler», «navaja safari»…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && search()}
          />
          <Button variant="outline" disabled={searching} onClick={search}>
            {searching ? "Buscando..." : "Buscar"}
          </Button>
        </div>
        {results.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {results.map((r) => (
              <button
                key={r.image}
                type="button"
                className="rounded-md border p-2 text-left text-xs hover:border-primary"
                onClick={() => pick(r)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={r.image} alt="" className="mx-auto h-14 object-contain" />
                <span className="mt-1 block font-medium">
                  {r.name}
                  {r.finish ? ` | ${r.finish}` : ""}
                </span>
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 grid gap-2 sm:grid-cols-3">
          <Input placeholder="Nombre (Karambit)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Input placeholder="Acabado (Doppler)" value={form.finish} onChange={(e) => setForm({ ...form, finish: e.target.value })} />
          <Input placeholder="Desgaste (opcional, no se enseña)" value={form.wear} onChange={(e) => setForm({ ...form, wear: e.target.value })} />
          <Input className="sm:col-span-3" placeholder="URL de la imagen (https://…)" value={form.image} onChange={(e) => setForm({ ...form, image: e.target.value })} />
          <label className="text-xs text-muted-foreground">
            Peso (sale)
            <Input value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} />
          </label>
          <label className="text-xs text-muted-foreground">
            Tira (1–100)
            <Input type="number" min={1} max={100} value={form.strip_weight} onChange={(e) => setForm({ ...form, strip_weight: e.target.value })} />
          </label>
          <label className="text-xs text-muted-foreground">
            Unidades que tienes
            <Input type="number" min={0} value={form.units} onChange={(e) => setForm({ ...form, units: e.target.value })} />
          </label>
        </div>
        <Button className="mt-3" disabled={busy || !form.name.trim() || !(num(form.weight) > 0)} onClick={add}>
          Añadir a la lista
        </Button>
      </div>
    </div>
  );
}
