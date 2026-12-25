import { describe, expect, it } from "vitest";

import { winnerCodeFromComments } from "./index";

describe("winnerCodeFromComments", () => {
  it("saca el código de la nota que deja el sorteo", () => {
    const comments = [
      { created_at: 1, message: "Código entregado al ganador: SB-2500-XYZ. No se pudo enviar el email al ganador: hay que avisarle a mano." },
    ];
    expect(winnerCodeFromComments(comments)).toBe("SB-2500-XYZ");
    expect(winnerCodeFromComments([{ message: "Código entregado al ganador: ABC123." }])).toBe("ABC123");
  });

  it("usa la última nota y aguanta comentarios raros", () => {
    expect(
      winnerCodeFromComments([
        { message: "Código entregado al ganador: VIEJO. Email enviado al ganador." },
        null,
        { message: 3 },
        { message: "Código entregado al ganador: NUEVO. Email enviado al ganador." },
      ])
    ).toBe("NUEVO");
  });

  it("null sin nota o sin comentarios", () => {
    expect(winnerCodeFromComments(null)).toBeNull();
    expect(winnerCodeFromComments([{ message: "No se pudo enviar el email al ganador: hay que avisarle a mano." }])).toBeNull();
  });
});
