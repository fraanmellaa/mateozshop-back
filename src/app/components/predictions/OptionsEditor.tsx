"use client";

import { Plus, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { CLASSIC_LETTERS, CLASSIC_MAX_OPTIONS, CLASSIC_MIN_OPTIONS } from "../../utils/classicPredictions/schema";

/**
 * Lista de opciones de una predicción Classic: de 2 a 6, cada una con su letra
 * (la que se usa en el chat: `!bet A 500`).
 */
export default function OptionsEditor({
  options,
  onChange,
  idPrefix,
}: {
  options: string[];
  onChange: (options: string[]) => void;
  idPrefix: string;
}) {
  const set = (index: number, value: string) => onChange(options.map((option, i) => (i === index ? value : option)));
  const PLACEHOLDERS = ["Sí", "No"];

  return (
    <div className="grid gap-2">
      <Label>Opciones (de {CLASSIC_MIN_OPTIONS} a {CLASSIC_MAX_OPTIONS})</Label>
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map((option, index) => (
          <div key={index} className="flex items-center gap-2">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border text-sm font-semibold">
              {CLASSIC_LETTERS[index]}
            </span>
            <Input
              id={`${idPrefix}-${index}`}
              aria-label={`Opción ${CLASSIC_LETTERS[index]}`}
              maxLength={40}
              placeholder={PLACEHOLDERS[index] ?? ""}
              value={option}
              onChange={(e) => set(index, e.target.value)}
            />
            {options.length > CLASSIC_MIN_OPTIONS && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                title={`Quitar la opción ${CLASSIC_LETTERS[index]}`}
                onClick={() => onChange(options.filter((_, i) => i !== index))}
              >
                <X className="h-4 w-4" />
              </Button>
            )}
          </div>
        ))}
      </div>
      {options.length < CLASSIC_MAX_OPTIONS && (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => onChange([...options, ""])}>
            <Plus className="mr-1 h-4 w-4" />
            Añadir opción
          </Button>
        </div>
      )}
    </div>
  );
}

/** ¿Vale la lista para guardar? Todas con texto y sin repetir. */
export function optionsAreValid(options: string[]): boolean {
  const clean = options.map((option) => option.trim().toLowerCase());
  return (
    clean.length >= CLASSIC_MIN_OPTIONS &&
    clean.length <= CLASSIC_MAX_OPTIONS &&
    clean.every(Boolean) &&
    new Set(clean).size === clean.length
  );
}
