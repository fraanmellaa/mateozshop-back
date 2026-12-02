import { STREAM_POINTS_MAX } from "@/app/utils/economy/schema";

import { TEXT_COMMAND_ALIASES, type TextCommandKey } from "./textCommands";

/**
 * Comandos del chat (Kick y Twitch). Módulo puro: solo entiende el texto.
 *
 *   !bet A 500      juega 500 puntos a la opción A de la predicción abierta
 *   !bet a all      juega todo el saldo
 *   !paga 350       pone su número en «¿cuánto paga el bono?» (350€, 350,50…);
 *                   también `!prediccion 350` y `!p 350`
 *   !puntos         pregunta su saldo
 *   !puja           la puja que va ahora
 *   !top            el top 3 del mes
 *   !comandos       la lista de comandos
 *   !prediccion     qué predicción hay abierta ahora (sin número: solo informa)
 *   !bonos, !discord, !tienda…  comandos de texto (ver `textCommands`); lo
 *                   que vaya detrás de la palabra no importa
 *
 * Solo el streamer o un moderador:
 *   !lluvia 50      reparte puntos
 *   !cerrar         cierra la predicción que esté abierta
 */
export type ChatCommand =
  | { type: "rain"; points: number }
  | { type: "bet"; option: number; amount: number | null; all: boolean }
  | { type: "vote"; number: number }
  | { type: "points" }
  | { type: "auction" }
  | { type: "top" }
  | { type: "help" }
  | { type: "prediction" }
  | { type: "close" }
  | { type: "text"; key: TextCommandKey };

/** Comandos que no llevan nada detrás. */
const SIMPLE: Record<string, ChatCommand> = {
  puntos: { type: "points" },
  puja: { type: "auction" },
  top: { type: "top" },
  comandos: { type: "help" },
  // Con número (`!prediccion 350`) es un voto, como `!paga`; sin él, solo informa.
  prediccion: { type: "prediction" },
  "predicción": { type: "prediction" },
  cerrar: { type: "close" },
};

const COMMAND_WORD =
  /^!(lluvia|bigwin|maxwin|bet|paga|prediccion|predicción|p|puntos|puja|top|comandos|cerrar)(\s|$)/i;

/** `!discord` (o `!discord lo que sea`): el comando de texto de esa palabra, o null. */
function textCommandKey(text: string): TextCommandKey | null {
  const match = /^!([a-zñáéíóú]+)(\s|$)/i.exec(text);
  return match ? TEXT_COMMAND_ALIASES[match[1].toLowerCase()] ?? null : null;
}

/** ¿El mensaje es un comando (bien o mal escrito)? Los comandos no cuentan como actividad de chat. */
export function isChatCommand(text: string): boolean {
  const trimmed = text.trim();
  return COMMAND_WORD.test(trimmed) || textCommandKey(trimmed) !== null;
}

/** Entero escrito a mano: «500», «1000» o «1.000». null si no lo es. */
function parseWhole(raw: string): number | null {
  if (!/^(\d{1,3}(\.\d{3})+|\d{1,9})$/.test(raw)) return null;
  const value = Number(raw.replace(/\./g, ""));
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * `!lluvia 50`: la cantidad de puntos por persona. Admite el punto de los miles
 * (`!lluvia 1.000`). `!bigwin` y `!maxwin` ya no reparten: el tipo sale de la
 * cantidad.
 */
export function parseRainCommand(text: string): { points: number } | null {
  const match = /^!lluvia\s+(\S+)$/i.exec(text.trim());
  const points = match ? parseWhole(match[1]) : null;
  return points !== null && points >= 1 && points <= STREAM_POINTS_MAX ? { points } : null;
}

/**
 * `!bet A 500` o `!bet a all` (también «todo»): la opción por su letra (A–F,
 * como posición 0–5) y la cantidad. null si le falta algo o está mal escrito.
 */
export function parseBetCommand(text: string): { option: number; amount: number | null; all: boolean } | null {
  const match = /^!bet\s+([a-f])\s+(\S+)$/i.exec(text.trim());
  if (!match) return null;
  const option = match[1].toLowerCase().charCodeAt(0) - 97;
  if (/^(all|todo)$/i.test(match[2])) return { option, amount: null, all: true };
  const amount = parseWhole(match[2]);
  return amount !== null && amount >= 1 && amount <= 100_000_000 ? { option, amount, all: false } : null;
}

/**
 * `!paga 350` (o `!prediccion 350`, `!p 350`): un número con dos decimales como mucho. Admite el símbolo
 * (`350€`, `287x`), la coma o el punto decimal (`350,50`, `350.5`) y el punto de
 * los miles (`1.250` son mil doscientos cincuenta; `1.250,5` también vale).
 */
export function parseVoteCommand(text: string): { number: number } | null {
  const match = /^!(?:paga|prediccion|predicción|p)\s+([\d.,]+)\s*(?:€|eur|euros?|x)?$/i.exec(text.trim());
  if (!match) return null;
  const raw = match[1];
  let value: number;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(raw)) value = Number(raw.replace(/\./g, "").replace(",", "."));
  else if (/^\d{1,9}([.,]\d{1,2})?$/.test(raw)) value = Number(raw.replace(",", "."));
  else return null;
  return Number.isFinite(value) && value >= 0 && value <= 999_999_999 ? { number: value } : null;
}

/** El comando de un mensaje, o null si no lo es o está mal escrito. */
export function parseChatCommand(text: string): ChatCommand | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("!")) return null;
  const simple = /^!([a-zñáéíóú]+)$/i.exec(trimmed);
  if (simple && SIMPLE[simple[1].toLowerCase()]) return SIMPLE[simple[1].toLowerCase()];
  const key = textCommandKey(trimmed);
  if (key) return { type: "text", key };
  const rain = parseRainCommand(trimmed);
  if (rain) return { type: "rain", ...rain };
  const bet = parseBetCommand(trimmed);
  if (bet) return { type: "bet", ...bet };
  const vote = parseVoteCommand(trimmed);
  if (vote) return { type: "vote", ...vote };
  return null;
}
