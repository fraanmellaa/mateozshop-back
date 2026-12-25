"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import ImageField from "../loot-boxes/ImageField";
import type { Slot } from "../utils/slots";

type Values = { name: string; provider: string; imageUrl: string | null; isActive: boolean };

async function call(url: string, method: string, body?: unknown) {
  const response = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.success === false) throw new Error(payload?.error ?? "Error desconocido");
}

export default function PageBody({ initial }: { initial: { available: boolean; items: Slot[] } }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  // null = cerrado; { slot: null } = nuevo.
  const [form, setForm] = useState<{ slot: Slot | null } | null>(null);

  const visible = useMemo(() => {
    const text = search.trim().toLowerCase();
    return text
      ? initial.items.filter((slot) => `${slot.name} ${slot.provider}`.toLowerCase().includes(text))
      : initial.items;
  }, [initial.items, search]);

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    try {
      await action();
      toast.success(done);
      router.refresh();
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se ha podido guardar");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (values: Values) => {
    const slot = form?.slot ?? null;
    const ok = await run(
      () => call(slot ? `/api/admin/slots/${slot.id}` : "/api/admin/slots", slot ? "PUT" : "POST", values),
      slot ? "Slot guardado" : "Slot añadido"
    );
    if (ok) setForm(null);
  };

  const toggle = (slot: Slot) =>
    run(
      () =>
        call(`/api/admin/slots/${slot.id}`, "PUT", {
          name: slot.name,
          provider: slot.provider,
          imageUrl: slot.imageUrl,
          isActive: !slot.isActive,
        }),
      slot.isActive ? "Slot oculto: ya no sale al elegir" : "Slot visible otra vez"
    );

  const remove = (slot: Slot) => {
    if (!confirm(`¿Borrar «${slot.name}»? Las predicciones que lo llevaban se quedan sin slot.`)) return;
    return run(() => call(`/api/admin/slots/${slot.id}`, "DELETE"), "Slot borrado");
  };

  if (!initial.available) {
    return (
      <div className="py-4">
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-200">
          Falta aplicar la migración 0049 en Supabase. Hasta entonces no hay lista de slots.
        </p>
      </div>
    );
  }

  return (
    <div className="w-full space-y-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-muted-foreground">
          {initial.items.length} slots. Al abrir una predicción puedes elegir de qué bono va: sale en el overlay con su
          imagen, su proveedor y la apuesta. Los ocultos no salen al elegir.
        </p>
        <div className="flex gap-2">
          <Input
            className="w-56"
            placeholder="Buscar por nombre o proveedor"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button onClick={() => setForm({ slot: null })}>
            <Plus className="mr-2 h-4 w-4" />
            Nuevo slot
          </Button>
        </div>
      </div>

      <div className="rounded-md border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Imagen</TableHead>
              <TableHead>Nombre</TableHead>
              <TableHead>Proveedor</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead className="text-right">Acciones</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.length ? (
              visible.map((slot) => (
                <TableRow key={slot.id}>
                  <TableCell>
                    {slot.imageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element -- miniatura del almacén propio
                      <img src={slot.imageUrl} alt="" className="h-12 w-12 rounded object-cover" />
                    ) : (
                      <span className="text-xs text-muted-foreground">Sin imagen</span>
                    )}
                  </TableCell>
                  <TableCell className="font-medium">{slot.name}</TableCell>
                  <TableCell>{slot.provider || "—"}</TableCell>
                  <TableCell>
                    <span
                      className={`rounded-full px-2 py-1 text-xs font-medium ${
                        slot.isActive ? "bg-green-500/20 text-green-300" : "bg-gray-500/20 text-gray-300"
                      }`}
                    >
                      {slot.isActive ? "Visible" : "Oculto"}
                    </span>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        title={slot.isActive ? "Ocultar" : "Volver a mostrar"}
                        disabled={busy}
                        onClick={() => toggle(slot)}
                      >
                        {slot.isActive ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </Button>
                      <Button variant="ghost" size="icon" title="Editar" disabled={busy} onClick={() => setForm({ slot })}>
                        <Pencil className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" size="icon" title="Borrar" disabled={busy} onClick={() => remove(slot)}>
                        <Trash2 className="h-4 w-4 text-red-500" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={5} className="h-24 text-center">
                  {initial.items.length ? "Ningún slot coincide con la búsqueda." : "Todavía no hay slots."}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>

      {form && (
        <SlotDialog key={form.slot?.id ?? "new"} slot={form.slot} busy={busy} onClose={() => setForm(null)} onSave={save} />
      )}
    </div>
  );
}

function SlotDialog({
  slot,
  busy,
  onClose,
  onSave,
}: {
  slot: Slot | null;
  busy: boolean;
  onClose: () => void;
  onSave: (values: Values) => Promise<void>;
}) {
  const [name, setName] = useState(slot?.name ?? "");
  const [provider, setProvider] = useState(slot?.provider ?? "");
  const [imageUrl, setImageUrl] = useState(slot?.imageUrl ?? "");
  const [isActive, setIsActive] = useState(slot?.isActive ?? true);
  const [uploading, setUploading] = useState(false);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{slot ? "Editar slot" : "Nuevo slot"}</DialogTitle>
          <DialogDescription>
            La imagen se sube desde aquí: no enlaces imágenes de webs de casinos ni de proveedores.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="slot-name">Nombre</Label>
            <Input id="slot-name" maxLength={80} placeholder="Gates of Olympus" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="slot-provider">Proveedor</Label>
            <Input id="slot-provider" maxLength={60} placeholder="Pragmatic Play" value={provider} onChange={(e) => setProvider(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label>Imagen (opcional)</Label>
            <ImageField
              value={imageUrl}
              onChange={setImageUrl}
              onBusy={setUploading}
              folder="slots"
              uploadOnly
              emptyHint="Sin imagen, en el overlay se ve solo el nombre."
            />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Visible al elegir slot
          </label>
        </div>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button
            disabled={busy || uploading || !name.trim()}
            onClick={() => onSave({ name: name.trim(), provider: provider.trim(), imageUrl: imageUrl || null, isActive })}
          >
            {busy ? "Guardando..." : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
