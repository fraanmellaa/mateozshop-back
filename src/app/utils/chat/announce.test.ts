import { describe, expect, it, vi } from "vitest";

// Solo se prueban los textos: ni base de datos ni chat.
vi.mock("@/lib/supabase/admin", () => ({ getSupabaseAdmin: () => ({}) }));

import type { ClassicPrediction } from "@/app/utils/classicPredictions";
import type { StreamOverlayPrediction } from "@/app/utils/streamPredictions";

import { cleanChatText, groupChatTexts } from "./bot";
import { bonusNotice, classicNotice, rainText } from "./eventTexts";
import { fmtClock, fmtInt, fmtNum } from "./format";
import { COMMANDS_TEXT, auctionText, chatRequestId, predictionInfoText, topText } from "./run";

describe("números", () => {
  it("miles con punto y decimales con coma", () => {
    expect(fmtInt(12350)).toBe("12.350");
    expect(fmtInt(177)).toBe("177");
    expect(fmtNum(287.5)).toBe("287,5");
    expect(fmtNum(1250)).toBe("1.250");
    expect(fmtNum(350.55)).toBe("350,55");
    expect(fmtClock(245)).toBe("4:05");
    expect(fmtClock(3723)).toBe("1:02:03");
  });
});

const NOW = 1_800_000_000;

const bonus = (extra: Partial<StreamOverlayPrediction>): StreamOverlayPrediction => ({
  id: 12,
  status: "open",
  question: "¿Cuánto paga el bono?",
  unit: "€",
  winnerPoints: 2500,
  closesAt: NOW + 60,
  votes: 47,
  median: 8493,
  recent: [],
  result: null,
  winner: null,
  closest: [],
  slot: { id: 1, name: "Le Fútbol", provider: "Hacksaw", image: null, bet: 50 },
  ...extra,
});

const classic = (extra: Partial<ClassicPrediction>): ClassicPrediction =>
  ({
    id: 7,
    title: "¿Cuánto sacamos en el bonus hunt?",
    options: [
      { text: "0 - 11.000", pool: 5050, bettors: 4 },
      { text: "11.001 - 23.000", pool: 12525, bettors: 9 },
      { text: "Más de 23.000", pool: 17425, bettors: 12 },
    ],
    winnerIndex: null,
    slot: null,
    status: "open",
    votable: true,
    lockMode: "manual",
    locksAt: null,
    refunded: false,
    ...extra,
  }) as ClassicPrediction;

describe("«¿cuánto paga el bono?» en el chat", () => {
  it("abierta: el bono, cómo votar, el tiempo y el premio; en Kick, además, dónde vincularse", () => {
    expect(bonusNotice(bonus({}), "kick", NOW)).toEqual({
      estado: "abierta",
      texto:
        "🎰 ¡PREDICCIÓN ABIERTA! ¿Cuánto paga el bono de Le Fútbol (50€)? Escribe !paga y tu número, por ejemplo !paga 350. " +
        "Tienes 60 s. Premio: 2.500 pts al que más se acerque. · Vincula tu cuenta en https://mateoz.com",
    });
    const twitch = bonusNotice(bonus({}), "twitch", NOW).texto;
    expect(twitch).toContain("Tienes 60 s. Premio: 2.500 pts al que más se acerque.");
    expect(twitch).not.toContain("mateoz.com");
  });

  it("abierta sin slot ni tiempo: va la pregunta tal cual y no promete segundos", () => {
    const text = bonusNotice(bonus({ slot: null, closesAt: null }), "twitch", NOW).texto;
    expect(text).toBe(
      "🎰 ¡PREDICCIÓN ABIERTA! ¿Cuánto paga el bono? Escribe !paga y tu número, por ejemplo !paga 350. Premio: 2.500 pts al que más se acerque."
    );
  });

  it("cerrada: participantes y media con los números en español", () => {
    expect(bonusNotice(bonus({ status: "closed" }), "kick", NOW)).toEqual({
      estado: "cerrada",
      texto: "🔒 ¡PREDICCIONES CERRADAS! 47 participantes · media del chat 8.493€. ¡Suerte!",
    });
    expect(bonusNotice(bonus({ status: "closed", votes: 1, median: null }), "kick", NOW).texto).toBe(
      "🔒 ¡PREDICCIONES CERRADAS! 1 participante. ¡Suerte!"
    );
  });

  it("resultado: lo que ha pagado, el multiplicador, quién gana y si lo ha clavado", () => {
    const resolved = bonus({ status: "resolved", result: 8493, winner: { name: "luciagg", number: 8500, origin: "kick" } });
    expect(bonusNotice(resolved, "twitch", NOW)).toEqual({
      estado: "resultado",
      texto: "🎉 ¡TENEMOS GANADOR! El bono ha pagado 8.493€ (169,9x). Gana @luciagg con 8.500€ y se lleva 2.500 pts.",
    });
    const exact = bonus({ status: "resolved", result: 350, winner: { name: "ana", number: 350, origin: "web" } });
    expect(bonusNotice(exact, "kick", NOW).texto).toBe(
      "🎉 ¡TENEMOS GANADOR! El bono ha pagado 350€ (7x). Gana @ana con 350€ ¡CLAVADO! 🎯 y se lleva 2.500 pts."
    );
    expect(bonusNotice(bonus({ status: "resolved", result: 287.5, winner: null }), "kick", NOW).texto).toBe(
      "💰 El bono ha pagado 287,5€ (5,8x). Nadie había votado."
    );
    // Sin la apuesta del bono no se puede saber el multiplicador: no se pone.
    const noBet = bonus({ status: "resolved", result: 120, winner: null, slot: null });
    expect(bonusNotice(noBet, "kick", NOW).texto).toBe("💰 El bono ha pagado 120€. Nadie había votado.");
  });

  it("anulada", () => {
    expect(bonusNotice(bonus({ status: "cancelled" }), "kick", NOW)).toEqual({ estado: "anulada", texto: "❌ Predicción anulada." });
  });
});

describe("predicción con puntos en el chat", () => {
  it("abierta: el título, las opciones con su letra y cómo apostar", () => {
    expect(classicNotice(classic({}), "twitch", NOW)).toEqual({
      estado: "abierta",
      texto:
        "🎲 ¡APUESTAS ABIERTAS! ¿Cuánto sacamos en el bonus hunt? · A) 0 - 11.000 · B) 11.001 - 23.000 · C) Más de 23.000 · " +
        "Apuesta con !bet A 500 (o !bet A all).",
    });
    const timed = classicNotice(classic({ lockMode: "timer", locksAt: NOW + 120 }), "kick", NOW).texto;
    expect(timed).toContain("(o !bet A all). Tienes 2 min. · Vincula tu cuenta en https://mateoz.com");
  });

  it("cerrada: lo que hay en juego (también cuando se le acaba el tiempo)", () => {
    const text = "🔒 ¡APUESTAS CERRADAS! 35.000 pts en juego.";
    expect(classicNotice(classic({ status: "locked", votable: false }), "kick", NOW)).toEqual({ estado: "cerrada", texto: text });
    expect(classicNotice(classic({ votable: false }), "kick", NOW).texto).toBe(text);
  });

  it("resultado: la letra, la opción, cuántos aciertan y el bote", () => {
    expect(classicNotice(classic({ status: "resolved", votable: false, winnerIndex: 2 }), "kick", NOW)).toEqual({
      estado: "resultado",
      texto: "🏆 ¡GANA LA C! (Más de 23.000) 12 personas se reparten 35.000 pts.",
    });
    const nobody = classic({ status: "resolved", votable: false, winnerIndex: 0, refunded: true });
    expect(classicNotice(nobody, "kick", NOW).texto).toBe("🏆 Gana la A. Nadie acertó: se devuelven los puntos.");
  });

  it("anulada", () => {
    expect(classicNotice(classic({ status: "cancelled" }), "kick", NOW)).toEqual({
      estado: "anulada",
      texto: "❌ Apuestas anuladas: se devuelven todos los puntos.",
    });
  });
});

describe("lluvias y comandos", () => {
  it("lluvia", () => {
    expect(rainText(1250)).toBe("💰 ¡LLUVIA DE 1.250 PUNTOS para los que estáis viendo el directo!");
  });

  it("!puja: la puja que cierra antes; en Kick termina con la web", () => {
    const auction = { name: "GTA VI (PS5)", bid: 7200, bidder: "alvaro_23", minBid: 7500, left: 245 };
    expect(auctionText(auction, "kick")).toBe(
      "Se puja por GTA VI (PS5): 7.200 pts, va ganando @alvaro_23, cierra en 4:05 · https://mateoz.com"
    );
    expect(auctionText(auction, "twitch")).toBe("Se puja por GTA VI (PS5): 7.200 pts, va ganando @alvaro_23, cierra en 4:05");
    expect(auctionText({ ...auction, bidder: null }, "twitch")).toBe(
      "Se puja por GTA VI (PS5): sin pujas todavía, puja mínima 7.500 pts, cierra en 4:05"
    );
    expect(auctionText(null, "kick")).toBe("Ahora no hay ninguna puja abierta");
  });

  it("!top y !comandos", () => {
    expect(
      topText([
        { position: 1, username: "a", points: 182400 },
        { position: 2, username: "b", points: 151900 },
        { position: 3, username: "c", points: 139250 },
      ])
    ).toBe("Top del mes: 1. @a 182.400 · 2. @b 151.900 · 3. @c 139.250");
    expect(topText([])).toBe("Todavía no hay top este mes");
    expect(COMMANDS_TEXT).toBe("!puntos · !prediccion · !paga 350 · !bet A 500 · !puja · !top · !bonos · !barcelona · !granmadrid · !betfair · !dazn · !yocasino · !marathon · !betway · !tienda · !extension · !vip · !discord · !horario · !jr");
  });
});

describe("!prediccion: qué hay abierto ahora", () => {
  it("sin nada abierto", () => {
    expect(predictionInfoText(null, null, NOW)).toBe("Ahora no hay ninguna predicción abierta");
    expect(predictionInfoText(bonus({ status: "resolved" }), classic({ status: "resolved", votable: false }), NOW)).toBe(
      "Ahora no hay ninguna predicción abierta"
    );
  });

  it("«¿cuánto paga?» abierto: la pregunta, cómo votar y lo que queda", () => {
    expect(predictionInfoText(bonus({}), null, NOW)).toBe(
      "Predicción abierta: ¿Cuánto paga el bono de Le Fútbol (50€)? Vota con !paga y tu número, por ejemplo !paga 350. Quedan 1:00."
    );
    expect(predictionInfoText(bonus({ status: "closed" }), null, NOW)).toBe(
      "Predicción cerrada: ¿Cuánto paga el bono de Le Fútbol (50€)? Falta el resultado."
    );
  });

  it("predicción con puntos, y las dos a la vez", () => {
    expect(predictionInfoText(null, classic({}), NOW)).toBe(
      "Apuestas abiertas: ¿Cuánto sacamos en el bonus hunt? · A) 0 - 11.000 · B) 11.001 - 23.000 · C) Más de 23.000 · Apuesta con !bet A 500"
    );
    expect(predictionInfoText(null, classic({ status: "locked", votable: false }), NOW)).toBe(
      "Apuestas cerradas: ¿Cuánto sacamos en el bonus hunt? · Falta el resultado."
    );
    const both = predictionInfoText(bonus({ slot: null, closesAt: null }), classic({}), NOW);
    expect(both).toMatch(/^Predicción abierta: ¿Cuánto paga el bono\? Vota con !paga .* · Apuestas abiertas: /);
    expect(both).not.toMatch(/mateoz\.com|https?:/);
  });
});

describe("en Twitch ningún mensaje lleva la web ni enlaces", () => {
  it("ni los avisos de las predicciones, ni las lluvias, ni las respuestas a los comandos", () => {
    const winner = { name: "luciagg", number: 290, origin: "twitch" as const };
    const texts = [
      ...(["open", "closed", "resolved", "cancelled"] as const).map(
        (status) => bonusNotice(bonus({ status, result: 287.5, winner }), "twitch", NOW).texto
      ),
      bonusNotice(bonus({ status: "resolved", result: 100, winner: null }), "twitch", NOW).texto,
      classicNotice(classic({}), "twitch", NOW).texto,
      classicNotice(classic({ lockMode: "timer", locksAt: NOW + 60 }), "twitch", NOW).texto,
      classicNotice(classic({ status: "locked", votable: false }), "twitch", NOW).texto,
      classicNotice(classic({ status: "resolved", votable: false, winnerIndex: 1 }), "twitch", NOW).texto,
      classicNotice(classic({ status: "cancelled" }), "twitch", NOW).texto,
      rainText(200),
      auctionText({ name: "PS5", bid: 100, bidder: "ana", minBid: 150, left: 30 }, "twitch"),
      auctionText(null, "twitch"),
      topText([{ position: 1, username: "a", points: 1 }]),
      COMMANDS_TEXT,
    ];
    expect(texts).toHaveLength(15);
    for (const text of texts) {
      expect(text, text).not.toMatch(/mateoz\.com|https?:|www\./i);
      expect(text.length, text).toBeLessThanOrEqual(450);
    }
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
