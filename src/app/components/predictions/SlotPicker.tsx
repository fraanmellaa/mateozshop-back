"use client";

import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { Slot } from "../../utils/slots";

export type SlotChoice = { slotId: number | null; slotBet: string };
export const NO_SLOT: SlotChoice = { slotId: null, slotBet: "" };

/** Lo que se manda a la API: el slot y la apuesta en € (si se indicó y es válida). */
export function slotPayload(choice: SlotChoice): { slotId?: number; slotBet?: number } {
  if (choice.slotId === null) return {};
  const bet = Number(choice.slotBet.replace(",", "."));
  return { slotId: choice.slotId, ...(choice.slotBet.trim() && Number.isFinite(bet) && bet > 0 ? { slotBet: Math.round(bet * 100) / 100 } : {}) };
}

/**
 * Campo opcional «Bono» de una predicción: se busca el slot por su nombre en la
 * lista del panel (/slots) y se puede indicar la apuesta en €. «Usar como
 * título» rellena la pregunta con «¿Cuánto paga el bono de {slot}?».
 */
export default function SlotPicker({
  value,
  onChange,
  onUseAsTitle,
}: {
  value: SlotChoice;
  onChange: (choice: SlotChoice) => void;
  onUseAsTitle: (title: string) => void;
}) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [search, setSearch] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/slots")
      .then(async (response) => {
        const payload = await response.json().catch(() => null);
        if (!response.ok || !payload?.success) throw new Error(payload?.error ?? "Error");
        return payload;
      })
      .then((payload) => {
        if (!cancelled) setSlots(((payload?.data?.items ?? []) as Slot[]).filter((slot) => slot.isActive));
      })
      .catch(() => {
        if (cancelled) return;
        setLoadFailed(true);
        setSlots([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = useMemo(() => slots?.find((slot) => slot.id === value.slotId) ?? null, [slots, value.slotId]);
  const matches = useMemo(() => {
    const text = search.trim().toLowerCase();
    if (!slots || !text) return [];
    return slots.filter((slot) => `${slot.name} ${slot.provider}`.toLowerCase().includes(text)).slice(0, 8);
  }, [slots, search]);

  if (loadFailed) {
    return (
      <div className="grid gap-1.5">
        <Label>Bono (opcional)</Label>
        <p className="text-xs text-red-400">No se han podido cargar los slots. Recarga la página para elegir uno.</p>
      </div>
    );
  }

  if (slots !== null && slots.length === 0) {
    return (
      <div className="grid gap-1.5">
        <Label>Bono (opcional)</Label>
        <p className="text-xs text-muted-foreground">Todavía no hay slots: añádelos en el menú «Slots».</p>
      </div>
    );
  }

  return (
    <div className="grid gap-1.5">
      <Label htmlFor="slot-search">Bono (opcional)</Label>
      {selected ? (
        <div className="flex flex-wrap items-center gap-3 rounded-md border p-2">
          {selected.imageUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- miniatura del almacén propio
            <img src={selected.imageUrl} alt="" className="h-10 w-10 rounded object-cover" />
          )}
          <div className="min-w-0">
            <p className="text-sm font-medium">{selected.name}</p>
            {selected.provider && <p className="text-xs text-muted-foreground">{selected.provider}</p>}
          </div>
          <Input
            className="w-32"
            inputMode="decimal"
            aria-label="Apuesta del bono en euros"
            placeholder="Apuesta €"
            value={value.slotBet}
            onChange={(e) => onChange({ ...value, slotBet: e.target.value })}
          />
          <Button type="button" variant="outline" size="sm" onClick={() => onUseAsTitle(`¿Cuánto paga el bono de ${selected.name}?`)}>
            Usar como título
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(NO_SLOT)}>
            Quitar
          </Button>
        </div>
      ) : (
        <>
          <Input
            id="slot-search"
            className="max-w-md"
            placeholder={slots === null ? "Cargando slots…" : "Busca el slot por su nombre"}
            disabled={slots === null}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {matches.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {matches.map((slot) => (
                <Button
                  key={slot.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    onChange({ slotId: slot.id, slotBet: "" });
                    setSearch("");
                  }}
                >
                  {slot.name}
                  {slot.provider ? ` · ${slot.provider}` : ""}
                </Button>
              ))}
            </div>
          )}
          {search.trim() && slots !== null && matches.length === 0 && (
            <p className="text-xs text-muted-foreground">Ningún slot con ese nombre. Añádelo en el menú «Slots».</p>
          )}
        </>
      )}
    </div>
  );
}
