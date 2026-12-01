import { describe, expect, it } from "vitest";

import { isChatCommand, parseBetCommand, parseChatCommand, parseRainCommand, parseVoteCommand } from "./commands";

describe("parseRainCommand", () => {
  it("lee la cantidad de «!lluvia 50», con o sin punto de los miles", () => {
    expect(parseRainCommand("!lluvia 50")).toEqual({ points: 50 });
    expect(parseRainCommand("  !LLUVIA   200 ")).toEqual({ points: 200 });
    expect(parseRainCommand("!lluvia 1000")).toEqual({ points: 1000 });
    expect(parseRainCommand("!lluvia 1.000")).toEqual({ points: 1000 });
  });

  it("sin cantidad válida no reparte nada", () => {
    for (const text of ["!lluvia", "!lluvia 0", "!lluvia -5", "!lluvia 1.5", "!lluvia 1,5", "!lluvia 50 ya", "!lluvia cincuenta", "!lluvia 999999999", "lluvia 50", "!lluvia50"]) {
      expect(parseRainCommand(text), text).toBeNull();
    }
  });

  it("!bigwin y !maxwin ya no reparten", () => {
    for (const text of ["!bigwin", "!bigwin 300", "!maxwin 1000"]) expect(parseRainCommand(text), text).toBeNull();
  });
});

describe("parseBetCommand", () => {
  it("opción por su letra y cantidad", () => {
    expect(parseBetCommand("!bet A 500")).toEqual({ option: 0, amount: 500, all: false });
    expect(parseBetCommand("!bet c 1.000")).toEqual({ option: 2, amount: 1000, all: false });
    expect(parseBetCommand("  !BET   f   25 ")).toEqual({ option: 5, amount: 25, all: false });
  });

  it("«all» (o «todo») juega todo el saldo", () => {
    expect(parseBetCommand("!bet a all")).toEqual({ option: 0, amount: null, all: true });
    expect(parseBetCommand("!bet B ALL")).toEqual({ option: 1, amount: null, all: true });
    expect(parseBetCommand("!bet b todo")).toEqual({ option: 1, amount: null, all: true });
  });

  it("mal escrito no juega nada", () => {
    for (const text of ["!bet", "!bet A", "!bet 500", "!bet 500 A", "!bet G 500", "!bet A 0", "!bet A -50", "!bet A 12.5", "!bet A 50 puntos", "!bet AB 50", "!betA 50", "bet A 50"]) {
      expect(parseBetCommand(text), text).toBeNull();
    }
  });
});

describe("parseVoteCommand", () => {
  it("número con símbolo, coma o punto decimal y punto de los miles", () => {
    expect(parseVoteCommand("!paga 350")).toEqual({ number: 350 });
    expect(parseVoteCommand("!paga 350€")).toEqual({ number: 350 });
    expect(parseVoteCommand("!paga 350 €")).toEqual({ number: 350 });
    expect(parseVoteCommand("!paga 350,50")).toEqual({ number: 350.5 });
    expect(parseVoteCommand("!paga 350.5")).toEqual({ number: 350.5 });
    expect(parseVoteCommand("!PAGA 287x")).toEqual({ number: 287 });
    expect(parseVoteCommand("!paga 1.250")).toEqual({ number: 1250 });
    expect(parseVoteCommand("!paga 1.250,5€")).toEqual({ number: 1250.5 });
    expect(parseVoteCommand("!paga 0")).toEqual({ number: 0 });
  });

  it("mal escrito no vota", () => {
    for (const text of ["!paga", "!paga mucho", "!paga -5", "!paga 3,555", "!paga 1,2,3", "!paga 350 400", "paga 350", "!paga €"]) {
      expect(parseVoteCommand(text), text).toBeNull();
    }
  });
});

describe("parseChatCommand", () => {
  it("reconoce cada comando", () => {
    expect(parseChatCommand("!puntos")).toEqual({ type: "points" });
    expect(parseChatCommand(" !Puntos ")).toEqual({ type: "points" });
    expect(parseChatCommand("!lluvia 50")).toEqual({ type: "rain", points: 50 });
    expect(parseChatCommand("!bet a all")).toEqual({ type: "bet", option: 0, amount: null, all: true });
    expect(parseChatCommand("!paga 350")).toEqual({ type: "vote", number: 350 });
    expect(parseChatCommand("hola !puntos")).toBeNull();
    expect(parseChatCommand("!puntos ya")).toBeNull();
    expect(parseChatCommand("!otra cosa")).toBeNull();
  });
});

describe("isChatCommand", () => {
  it("los comandos, bien o mal escritos, no cuentan como actividad de chat", () => {
    for (const text of ["!lluvia 50", "!lluvia", "!bigwin", "!maxwin 1000", " !Lluvia 20", "!bet a 50", "!bet", "!paga 3", "!puntos", "!PUNTOS ya"]) {
      expect(isChatCommand(text), text).toBe(true);
    }
    for (const text of ["que lluvia", "!lluviaza", "hola !lluvia 50", "!better", "!pagamos", "!puntosss"]) {
      expect(isChatCommand(text), text).toBe(false);
    }
  });
});

describe("comandos nuevos", () => {
  it("!prediccion y !p son lo mismo que !paga", () => {
    expect(parseChatCommand("!prediccion 350")).toEqual({ type: "vote", number: 350 });
    expect(parseChatCommand("!predicción 350,5")).toEqual({ type: "vote", number: 350.5 });
    expect(parseChatCommand("!p 1.250€")).toEqual({ type: "vote", number: 1250 });
    expect(parseChatCommand("!P 80")).toEqual({ type: "vote", number: 80 });
    expect(parseChatCommand("!p")).toBeNull();
    expect(parseChatCommand("!pepe 350")).toBeNull();
  });

  it("!puja, !top, !comandos y !cerrar van solos, sin nada detrás", () => {
    expect(parseChatCommand("!puja")).toEqual({ type: "auction" });
    expect(parseChatCommand(" !TOP ")).toEqual({ type: "top" });
    expect(parseChatCommand("!comandos")).toEqual({ type: "help" });
    expect(parseChatCommand("!cerrar")).toEqual({ type: "close" });
    expect(parseChatCommand("!puntos")).toEqual({ type: "points" });
    expect(parseChatCommand("!cerrar ya")).toBeNull();
    expect(parseChatCommand("!topo")).toBeNull();
  });

  it("tampoco cuentan como actividad de chat", () => {
    for (const text of ["!puja", "!top", "!comandos", "!cerrar", "!p 350", "!prediccion 350", "!cerrar ya"]) {
      expect(isChatCommand(text), text).toBe(true);
    }
    expect(isChatCommand("!pepe hola")).toBe(false);
    expect(isChatCommand("!topo")).toBe(false);
  });
});

describe("!prediccion", () => {
  it("sin número solo informa; con número es un voto, como !paga", () => {
    expect(parseChatCommand("!prediccion")).toEqual({ type: "prediction" });
    expect(parseChatCommand("!Predicción")).toEqual({ type: "prediction" });
    expect(parseChatCommand("!prediccion 350")).toEqual({ type: "vote", number: 350 });
    expect(parseChatCommand("!prediccion ya")).toBeNull();
    expect(isChatCommand("!prediccion")).toBe(true);
  });
});
