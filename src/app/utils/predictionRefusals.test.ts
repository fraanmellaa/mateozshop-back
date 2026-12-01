import { describe, expect, it } from "vitest";

import { ClassicPredictionError } from "@/app/utils/classicPredictions";
import { StreamPredictionError } from "@/app/utils/streamPredictions";

import { betRefusal, voteRefusal } from "./predictionRefusals";

describe("motivos de una apuesta rechazada", () => {
  const motivo = (code: string, extra = {}, amount: number | null = 100, balance: number | null = null) =>
    betRefusal(new ClassicPredictionError(code, 409, extra), amount, balance);

  it("traduce cada error a su motivo", () => {
    expect(motivo("NO_PREDICTION")?.motivo).toBe("SIN_PREDICCION");
    expect(motivo("PREDICTION_CLOSED")?.motivo).toBe("CERRADA");
    expect(motivo("INVALID_BET")?.motivo).toBe("OPCION");
    expect(motivo("GAMES_PAUSED")?.motivo).toBe("PAUSA");
    expect(motivo("USER_BANNED")?.motivo).toBe("BANEADO");
    expect(motivo("USER_NOT_FOUND")?.motivo).toBe("NO_VINCULADO");
  });

  it("dice a qué opción había apostado ya", () => {
    expect(motivo("SIDE_LOCKED", { option: 1 })).toMatchObject({
      motivo: "OTRA_OPCION",
      mensaje: "ya apostaste a la B: solo puedes añadir a esa",
    });
  });

  it("distingue quedarse corto de pasarse", () => {
    expect(motivo("BET_OUT_OF_RANGE", { min: 10, max: 5000 }, 5)).toMatchObject({
      motivo: "MINIMO",
      mensaje: "apuesta entre 10 y 5.000",
    });
    expect(motivo("BET_OUT_OF_RANGE", { min: 10, max: 5000 }, 9000)?.motivo).toBe("MAXIMO");
    // Con «all» y sin sitio: ya está en el máximo.
    expect(motivo("BET_OUT_OF_RANGE", { min: 1, max: 0 }, null)).toMatchObject({
      motivo: "MAXIMO",
      mensaje: "ya has llegado al máximo de esta apuesta",
    });
  });

  it("enseña el saldo cuando lo sabe", () => {
    expect(motivo("INSUFFICIENT_POINTS", {}, 500, 177)).toMatchObject({
      motivo: "SALDO",
      mensaje: "no tienes puntos (tienes 177)",
    });
    expect(motivo("INSUFFICIENT_POINTS")?.mensaje).toBe("no tienes puntos suficientes");
  });

  it("lo que no es un rechazo de negocio no se traduce", () => {
    expect(motivo("NOT_AVAILABLE")).toBeNull();
    expect(betRefusal(new Error("boom"), 100)).toBeNull();
  });
});

describe("motivos de un voto rechazado", () => {
  const motivo = (code: string) => voteRefusal(new StreamPredictionError(code, 409))?.motivo;

  it("traduce cada error a su motivo", () => {
    expect(motivo("NO_PREDICTION")).toBe("SIN_PREDICCION");
    expect(motivo("PREDICTION_CLOSED")).toBe("CERRADA");
    expect(motivo("ALREADY_VOTED")).toBe("YA_VOTADO");
    expect(motivo("INVALID_VOTE")).toBe("OPCION");
    expect(motivo("USER_BANNED")).toBe("BANEADO");
    expect(voteRefusal(new Error("boom"))).toBeNull();
  });
});
