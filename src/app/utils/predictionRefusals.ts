import { ClassicPredictionError } from "@/app/utils/classicPredictions";
import { classicLetter } from "@/app/utils/classicPredictions/schema";
import { StreamPredictionError } from "@/app/utils/streamPredictions";

/**
 * Por qué no ha entrado una apuesta (`!bet`) o un voto (`!paga`). Los mismos
 * motivos y los mismos textos para el chat de Kick y Twitch y para el bot de
 * Discord (`/api/discord/*` responde `{ motivo, mensaje }`). Los textos van en
 * minúscula y sin nombre: el chat les pone delante «@ana».
 */
export type Motivo =
  | "NO_VINCULADO"
  | "BANEADO"
  | "MAYOR_EDAD"
  | "SIN_PREDICCION"
  | "CERRADA"
  | "OPCION"
  | "OTRA_OPCION"
  | "SALDO"
  | "MINIMO"
  | "MAXIMO"
  | "YA_VOTADO"
  | "PAUSA"
  | "MINUTOS";

export type Refusal = { motivo: Motivo; mensaje: string; status: number };

const fmt = (value: number) => Math.round(value).toLocaleString("es-ES", { useGrouping: "always" });

export const NOT_LINKED: Refusal = { motivo: "NO_VINCULADO", mensaje: "vincula tu cuenta en la web", status: 404 };
export const BANNED: Refusal = { motivo: "BANEADO", mensaje: "tu cuenta no puede participar", status: 403 };
/** Igual que en la extensión: para apostar o votar hay que haber confirmado en la web que es mayor de 18. */
export const ADULT_REQUIRED: Refusal = { motivo: "MAYOR_EDAD", mensaje: "confirma en la web que eres mayor de edad", status: 403 };
/** Contra multicuentas: hace falta haber visto un mínimo de directo (ajuste del admin). */
export function watchTimeRefusal(minutes: unknown): Refusal {
  const n = Number(minutes) > 0 ? Math.round(Number(minutes)) : 15;
  return { motivo: "MINUTOS", mensaje: `necesitas haber visto ${fmt(n)} min de directo en total, sumando todos los directos (una vez cumplidos, ya vale para siempre)`, status: 403 };
}

export const TOO_FAST: Refusal = { motivo: "PAUSA", mensaje: "vas muy rápido, espera unos segundos", status: 429 };

/**
 * Motivo de una apuesta rechazada. `amount` es lo que se intentó poner (null con
 * «all») y `balance` el saldo, si se sabe. null si el error no es de estos
 * (migración sin aplicar, fallo interno…).
 */
export function betRefusal(error: unknown, amount: number | null, balance: number | null = null): Refusal | null {
  if (!(error instanceof ClassicPredictionError)) return null;
  switch (error.code) {
    case "NO_PREDICTION":
    case "PREDICTION_NOT_FOUND":
      return { motivo: "SIN_PREDICCION", mensaje: "no hay ninguna apuesta abierta", status: 404 };
    case "PREDICTION_CLOSED":
    case "PREDICTION_FINISHED":
      return { motivo: "CERRADA", mensaje: "las apuestas están cerradas", status: 409 };
    case "INVALID_BET":
      return { motivo: "OPCION", mensaje: "esa opción no existe", status: 400 };
    case "SIDE_LOCKED":
      return {
        motivo: "OTRA_OPCION",
        mensaje:
          typeof error.extra.option === "number"
            ? `ya apostaste a la ${classicLetter(error.extra.option)}: solo puedes añadir a esa`
            : "ya apostaste a otra opción",
        status: 409,
      };
    case "BET_OUT_OF_RANGE": {
      const min = Number(error.extra.min);
      const max = Number(error.extra.max);
      if (!(max >= min)) return { motivo: "MAXIMO", mensaje: "ya has llegado al máximo de esta apuesta", status: 409 };
      return {
        motivo: amount !== null && amount < min ? "MINIMO" : "MAXIMO",
        mensaje: `apuesta entre ${fmt(min)} y ${fmt(max)}`,
        status: 409,
      };
    }
    case "INSUFFICIENT_POINTS":
      return {
        motivo: "SALDO",
        mensaje: balance === null ? "no tienes puntos suficientes" : `no tienes puntos (tienes ${fmt(balance)})`,
        status: 409,
      };
    case "MIN_WATCH":
      return watchTimeRefusal(error.extra.minutes);
    case "GAMES_PAUSED":
      return { motivo: "PAUSA", mensaje: "las apuestas están en pausa, prueba en un rato", status: 409 };
    case "USER_BANNED":
      return BANNED;
    case "USER_NOT_FOUND":
      return NOT_LINKED;
    default:
      return null;
  }
}

/** Motivo de un voto rechazado en «¿cuánto paga?». null si el error no es de estos. */
export function voteRefusal(error: unknown): Refusal | null {
  if (!(error instanceof StreamPredictionError)) return null;
  switch (error.code) {
    case "NO_PREDICTION":
    case "PREDICTION_NOT_FOUND":
      return { motivo: "SIN_PREDICCION", mensaje: "no hay ninguna predicción abierta", status: 404 };
    case "PREDICTION_CLOSED":
      return { motivo: "CERRADA", mensaje: "la votación está cerrada", status: 409 };
    case "MIN_WATCH":
      return watchTimeRefusal(error.extra.minutes);
    case "ALREADY_VOTED":
      return { motivo: "YA_VOTADO", mensaje: "ya has puesto tu número", status: 409 };
    case "INVALID_VOTE":
      return { motivo: "OPCION", mensaje: "ese número no vale", status: 400 };
    case "USER_BANNED":
      return BANNED;
    case "USER_NOT_FOUND":
      return NOT_LINKED;
    default:
      return null;
  }
}
