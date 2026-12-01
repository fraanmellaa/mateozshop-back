import { z } from "zod";

/**
 * Predicciones (Classic): de 2 a 6 opciones, se juegan puntos normales y el
 * bote se reparte entre los que aciertan (migraciones 0042 y 0049). Módulo
 * puro: lo usan el servidor y el panel. No confundir con
 * `utils/streamPredictions` (voto gratis, un ganador) ni con
 * `utils/predictions` (los Pronósticos deportivos).
 */

const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const CLASSIC_LOCK_MODES = ["manual", "timer", "stream"] as const;
export type ClassicLockMode = (typeof CLASSIC_LOCK_MODES)[number];

export const CLASSIC_MIN_OPTIONS = 2;
export const CLASSIC_MAX_OPTIONS = 6;
/** Letra de cada opción por su posición: así se enseñan y así se juegan en el chat (`!bet A 500`). */
export const CLASSIC_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;
const SIDES = ["a", "b", "c", "d", "e", "f"] as const;
/** La letra en minúscula: como se guardaba cuando solo había dos opciones. */
export type ClassicSide = (typeof SIDES)[number];

export const classicLetter = (index: number): string => CLASSIC_LETTERS[index] ?? "?";
/** Posición (0–5) de una letra, o -1 si no es una letra de opción. */
export const classicIndexOfLetter = (letter: string): number => SIDES.indexOf(letter.trim().toLowerCase() as ClassicSide);

/** Desde dónde se juega o se vota: chat de Kick, chat de Twitch, extensión/web o el bot de Discord. */
export const BET_ORIGINS = ["kick", "twitch", "web", "discord"] as const;
export type BetOrigin = (typeof BET_ORIGINS)[number];
export const toBetOrigin = (value: unknown): BetOrigin =>
  (BET_ORIGINS as readonly unknown[]).includes(value) ? (value as BetOrigin) : "web";

export const CLASSIC_DEFAULT_MIN_BET = 10;
export const CLASSIC_DEFAULT_MAX_BET = 100_000;
export const CLASSIC_MAX_BET_LIMIT = 100_000_000;
/** Duración de la votación con temporizador, en segundos. */
export const CLASSIC_TIMER_MIN_SECONDS = 10;
export const CLASSIC_TIMER_MAX_SECONDS = 86_400;

/** Slot (bono) de una predicción: opcional, con la apuesta en € también opcional. */
export const slotFields = {
  slotId: int(1, Number.MAX_SAFE_INTEGER).nullish(),
  slotBet: z
    .number()
    .positive()
    .max(100_000)
    .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, { message: "Como mucho dos decimales" })
    .nullish(),
};

// El panel de antes mandaba `optionA` y `optionB`: se siguen admitiendo.
const withLegacyOptions = (input: unknown) => {
  if (!input || typeof input !== "object") return input;
  const body = input as Record<string, unknown>;
  if (body.options === undefined && typeof body.optionA === "string" && typeof body.optionB === "string") {
    return { ...body, options: [body.optionA, body.optionB] };
  }
  return input;
};

const texts = {
  title: z.string().trim().min(3, "La pregunta es demasiado corta").max(200),
  options: z
    .array(z.string().trim().min(1, "Hay una opción vacía").max(40))
    .min(CLASSIC_MIN_OPTIONS, "Pon al menos dos opciones")
    .max(CLASSIC_MAX_OPTIONS, "Como mucho seis opciones"),
  minBet: int(1, CLASSIC_MAX_BET_LIMIT),
  maxBet: int(1, CLASSIC_MAX_BET_LIMIT),
};

type Texts = { options: string[]; minBet: number; maxBet: number };
const checkTexts = (value: Texts, ctx: z.RefinementCtx) => {
  if (new Set(value.options.map((option) => option.toLowerCase())).size !== value.options.length) {
    ctx.addIssue({ code: "custom", message: "Hay opciones repetidas", path: ["options"] });
  }
  if (value.maxBet < value.minBet) {
    ctx.addIssue({ code: "custom", message: "El máximo no puede ser menor que el mínimo", path: ["maxBet"] });
  }
};

/** Abrir una predicción a mano desde el panel. */
export const createClassicPredictionSchema = z.preprocess(
  withLegacyOptions,
  z
    .object({
      ...texts,
      /** manual: la cierras tú · timer: se cierra sola a los `seconds` · stream: al acabar el directo. */
      lockMode: z.enum(CLASSIC_LOCK_MODES),
      seconds: int(CLASSIC_TIMER_MIN_SECONDS, CLASSIC_TIMER_MAX_SECONDS).optional(),
      ...slotFields,
    })
    .superRefine((value, ctx) => {
      checkTexts(value, ctx);
      if (value.lockMode === "timer" && value.seconds === undefined) {
        ctx.addIssue({ code: "custom", message: "Indica cuánto dura la votación", path: ["seconds"] });
      }
    })
);
export type CreateClassicPredictionInput = z.output<typeof createClassicPredictionSchema>;

/** Plantilla: predicción de serie que se abre sola en cada directo. */
export const classicTemplateSchema = z.preprocess(
  withLegacyOptions,
  z
    .object({
      ...texts,
      isActive: z.boolean(),
      sortOrder: int(0, 1000).optional(),
    })
    .superRefine(checkTexts)
);
export type ClassicTemplateInput = z.output<typeof classicTemplateSchema>;

// La opción se puede decir por su posición (`option`, lo de ahora) o por su
// letra (`winner` / `side`, lo que mandan el panel y la extensión de antes).
const optionIndex = int(0, CLASSIC_MAX_OPTIONS - 1).optional();

/** Posición de la opción de una acción o una jugada, venga como venga. null si no viene. */
export function optionOf(value: { option?: number; winner?: ClassicSide; side?: ClassicSide }): number | null {
  if (value.option !== undefined) return value.option;
  const letter = value.winner ?? value.side;
  return letter === undefined ? null : SIDES.indexOf(letter);
}

export const classicAdminActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("lock") }),
  z.object({ action: z.literal("cancel") }),
  z.object({ action: z.literal("resolve"), option: optionIndex, winner: z.enum(SIDES).optional() }),
]);

/** Jugada desde la extensión. `requestId` hace que repetir la petición no cobre dos veces. */
export const classicBetSchema = z
  .object({
    predictionId: int(1, Number.MAX_SAFE_INTEGER),
    option: optionIndex,
    side: z.enum(SIDES).optional(),
    amount: int(1, CLASSIC_MAX_BET_LIMIT),
    requestId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  })
  .refine((value) => optionOf(value) !== null, { message: "Falta la opción", path: ["option"] });
