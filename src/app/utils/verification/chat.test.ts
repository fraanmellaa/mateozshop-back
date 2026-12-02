import { describe, expect, it } from "vitest";

import { CHAT_MAX_LENGTH, cleanChatMessage, reviewNoticeText } from "./chat";

describe("chat de verificación · limpieza de mensajes", () => {
  it("recorta, quita caracteres raros y no deja más de una línea en blanco seguida", () => {
    expect(cleanChatMessage("  hola\u0000  que​ tal \n\n\n\n¿bien?  ", "user")).toBe("hola que tal \n\n¿bien?");
  });

  it("al usuario le quita los enlaces; al equipo no", () => {
    expect(cleanChatMessage("mira https://stake.com/x y www.otra.web", "user")).toBe("mira [enlace] y [enlace]");
    expect(cleanChatMessage("entra en https://mateoz.com/verificate", "mod")).toBe("entra en https://mateoz.com/verificate");
  });

  it("vacío o demasiado largo no vale", () => {
    expect(cleanChatMessage("   ", "user")).toBeNull();
    expect(cleanChatMessage(42, "user")).toBeNull();
    expect(cleanChatMessage("x".repeat(CHAT_MAX_LENGTH + 1), "user")).toBeNull();
    expect(cleanChatMessage("x".repeat(CHAT_MAX_LENGTH), "user")).toHaveLength(CHAT_MAX_LENGTH);
  });

  it("el HTML se guarda como texto (la web lo pinta escapado, nunca como HTML)", () => {
    expect(cleanChatMessage("<img src=x onerror=alert(1)>", "user")).toBe("<img src=x onerror=alert(1)>");
  });
});

describe("chat de verificación · aviso al resolver una captura", () => {
  it("rechazada, con el motivo y cómo pedir ayuda", () => {
    expect(reviewNoticeText("Betfair", false, " La captura no se lee bien ")).toBe(
      "❌ Tu verificación en Betfair se ha rechazado. Motivo: La captura no se lee bien. Si crees que es un error o tienes dudas, escríbenos aquí."
    );
  });

  it("aprobada", () => {
    expect(reviewNoticeText("Casino Barcelona", true, null)).toMatch(/^✅ Tu verificación en Casino Barcelona está aprobada/);
  });
});
