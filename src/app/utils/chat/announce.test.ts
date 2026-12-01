import { describe, expect, it, vi } from "vitest";

// Solo se prueban los textos: ni base de datos ni chat.
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({}) }));

import {
  classicLockedText,
  classicResolvedText,
  fmtInt,
  fmtNum,
  streamClosedText,
  streamPointsText,
  streamResolvedText,
} from "./announce";
import { cleanChatText, groupChatTexts } from "./bot";
import { chatRequestId } from "./run";

describe("números", () => {
  it("miles con punto y decimales con coma", () => {
    expect(fmtInt(12350)).toBe("12.350");
    expect(fmtInt(177)).toBe("177");
    expect(fmtNum(287.5)).toBe("287,5");
    expect(fmtNum(1250)).toBe("1.250");
    expect(fmtNum(350.55)).toBe("350,55");
  });
});

describe("avisos del bot", () => {
  it("lluvias", () => {
    expect(streamPointsText({ kind: "lluvia", points: 50, recipients: 37 })).toBe("Lluvia: 50 puntos para 37 personas del chat");
    expect(streamPointsText({ kind: "maxwin", points: 1000, recipients: 1 })).toBe("Max win: 1.000 puntos para 1 persona del chat");
  });

  it("apuestas: cierre y resultado", () => {
    expect(classicLockedText(37087)).toBe("Apuestas cerradas: 37.087 pts");
    const base = { winnerIndex: 2, winners: 12, total: 37087, refunded: false, cancelled: false };
    expect(classicResolvedText(base)).toBe("Gana la C: 12 personas se reparten 37.087 pts");
    expect(classicResolvedText({ ...base, winners: 1 })).toBe("Gana la C: 1 persona se lleva 37.087 pts");
    expect(classicResolvedText({ ...base, winners: 0, refunded: true })).toBe("Gana la C: nadie acertó, se devuelven los puntos");
    expect(classicResolvedText({ ...base, cancelled: true })).toBe("Apuesta anulada: se devuelven los puntos");
  });

  it("«¿cuánto paga?»: cierre y resultado", () => {
    expect(streamClosedText(47)).toBe("Votación cerrada: 47 personas");
    expect(streamResolvedText({ unit: "x", result: 287.5, winner: { name: "luciagg", number: 290 } })).toBe(
      "Ha pagado 287,5x: gana @luciagg con 290x"
    );
    expect(streamResolvedText({ unit: "€", result: 120, winner: null })).toBe("Ha pagado 120€: nadie participó");
  });
});

describe("respuestas agrupadas", () => {
  it("junta varias respuestas en un mensaje, sin partir ninguna ni pasarse del largo", () => {
    expect(groupChatTexts(["@ana 500 a la A", "@pepe 1.000 a la C"])).toEqual(["@ana 500 a la A · @pepe 1.000 a la C"]);
    const many = Array.from({ length: 40 }, (_, i) => `@usuario_numero_${i} 1.000 a la B`);
    const messages = groupChatTexts(many);
    expect(messages.length).toBeGreaterThan(1);
    expect(messages.every((message) => message.length <= 450)).toBe(true);
    expect(messages.join(" · ").split(" · ")).toEqual(many);
  });

  it("limpia saltos de línea y recorta lo que no cabe", () => {
    expect(cleanChatText("  @ana \n tienes   12 puntos ")).toBe("@ana tienes 12 puntos");
    expect(cleanChatText("x".repeat(400)).length).toBe(300);
  });
});

describe("chatRequestId", () => {
  it("sale del id del mensaje, con caracteres seguros y de 8 a 64 de largo", () => {
    expect(chatRequestId("kick", "01JABCDEF")).toBe("kick-01JABCDEF");
    expect(chatRequestId("twitch", "a1b2c3d4-e5f6-7890-abcd-ef1234567890")).toBe("twitch-a1b2c3d4-e5f6-7890-abcd-ef1234567890");
    expect(chatRequestId("kick", "x")).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(chatRequestId("kick", "raro/../ id".repeat(20))).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});
