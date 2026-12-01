import { z } from "zod";

import { CLASSIC_MAX_OPTIONS, CLASSIC_MIN_OPTIONS, slotFields } from "@/app/utils/classicPredictions/schema";
import { DEFAULT_VOTE_SECONDS, MAX_VOTE_SECONDS } from "@/app/utils/streamPredictions/schema";

/** Lo que mandan las acciones del panel del directo. Módulo puro (lo usa también la página). */

const id = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const titulo = z.string().trim().min(3, "El título es demasiado corto").max(200);

/** Con qué predicción va la acción: la que el panel tiene en pantalla. */
export const idSchema = z.object({ id });

export const abrirBonoSchema = z.object({
  titulo,
  slotId: slotFields.slotId,
  /** Apuesta del bono en €, opcional. */
  apuesta: slotFields.slotBet,
  /** Segundos para votar. 0 = se cierra a mano. */
  segundos: z.number().int().min(0).max(MAX_VOTE_SECONDS).default(DEFAULT_VOTE_SECONDS),
  /** Puntos para el ganador. Sin él, los de los ajustes. */
  premio: z.number().int().min(100, "El premio mínimo es 100 puntos").max(50_000, "El premio máximo es 50.000 puntos").optional(),
});

export const resultadoBonoSchema = z.object({
  id,
  euros: z
    .number()
    .min(0)
    .max(999_999_999)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, { message: "Como mucho dos decimales" }),
});

export const abrirApuestaSchema = z
  .object({
    titulo,
    opciones: z
      .array(z.string().trim().min(1, "Hay una opción vacía").max(40))
      .min(CLASSIC_MIN_OPTIONS, "Pon al menos dos opciones")
      .max(CLASSIC_MAX_OPTIONS, "Como mucho seis opciones"),
    /** Segundos para apostar; null = hasta que se cierre a mano. */
    segundos: z.number().int().min(10).max(86_400).nullable().default(null),
    slotId: slotFields.slotId,
    /** Plantilla de la que sale: se usan su mínimo y su máximo (los pone el admin). */
    plantillaId: id.nullish(),
  })
  .refine((value) => new Set(value.opciones.map((o) => o.toLowerCase())).size === value.opciones.length, {
    message: "Hay opciones repetidas",
    path: ["opciones"],
  });

export const ganadoraApuestaSchema = z.object({ id, opcion: z.string().trim().regex(/^[A-Fa-f]$/, "Elige la opción ganadora") });

/** Lluvia: de 10 a 1.000 puntos por persona. */
export const LLUVIA_MIN = 10;
export const LLUVIA_MAX = 1000;
export const LLUVIA_BOTONES = [20, 50, 200, 1000] as const;
export const lluviaSchema = z.object({
  puntos: z.number().int().min(LLUVIA_MIN, `Mínimo ${LLUVIA_MIN} puntos`).max(LLUVIA_MAX, `Máximo ${LLUVIA_MAX} puntos`),
});
