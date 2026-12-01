import { describe, expect, it } from "vitest";

import { REST_OF_WORLD_EXCLUDED, bonusesForCountry, countriesText, isSpainBonus } from "./countries";

const bonus = (name: string, countries: string[], extra: { blocked?: string[]; active?: boolean } = {}) => ({
  name,
  countries,
  blocked_countries: extra.blocked ?? [],
  is_active: extra.active ?? true,
});

const PANEL = [
  bonus("Betfair ES", ["ES"]),
  bonus("Betway ES", ["ES"]),
  bonus("Jugabet AR", ["AR"]),
  bonus("Betway PE", ["PE"]),
  bonus("Oculto PE", ["PE"], { active: false }),
  bonus("1Win mundo", ["ZZ"]),
  bonus("20Bet mundo", ["ZZ"], { blocked: ["JP"] }),
];

const seen = (country: string | null) => bonusesForCountry(PANEL, country).map((b) => b.name);

describe("bonusesForCountry", () => {
  it("España ve solo los casinos de España, nunca los de «Resto del mundo»", () => {
    expect(seen("ES")).toEqual(["Betfair ES", "Betway ES"]);
  });

  it("sin país, o con el código de «Resto del mundo» como país, cuenta como España", () => {
    expect(seen(null)).toEqual(seen("ES"));
    expect(seen("ZZ")).toEqual(seen("ES"));
  });

  it("un país con lista propia ve solo la suya, sin los ocultos", () => {
    expect(seen("AR")).toEqual(["Jugabet AR"]);
    expect(seen("PE")).toEqual(["Betway PE"]);
  });

  it("un país sin lista propia ve los de «Resto del mundo»", () => {
    expect(seen("EC")).toEqual(["1Win mundo", "20Bet mundo"]);
  });

  it("los países bloqueados de un casino tienen prioridad", () => {
    expect(seen("JP")).toEqual(["1Win mundo"]);
  });

  it("los mercados regulados sin lista propia no ven nada", () => {
    for (const code of REST_OF_WORLD_EXCLUDED) expect(seen(code), code).toEqual([]);
  });

  it("un mercado regulado sí ve un casino que tenga puesto su país", () => {
    const panel = [...PANEL, bonus("Con licencia AD", ["AD"])];
    expect(bonusesForCountry(panel, "AD").map((b) => b.name)).toEqual(["Con licencia AD"]);
  });

  it("si España se queda sin casinos no ve los del resto del mundo", () => {
    expect(bonusesForCountry([bonus("1Win mundo", ["ZZ"])], "ES")).toEqual([]);
  });
});

describe("isSpainBonus", () => {
  it("solo los casinos que salen en España", () => {
    expect(isSpainBonus(bonus("a", ["ES"]))).toBe(true);
    expect(isSpainBonus(bonus("b", ["ES", "AD"]))).toBe(true);
    expect(isSpainBonus(bonus("c", ["PE"]))).toBe(false);
    expect(isSpainBonus(bonus("d", ["ZZ"]))).toBe(false);
    expect(isSpainBonus(bonus("e", ["ES"], { blocked: ["ES"] }))).toBe(false);
  });
});

describe("countriesText", () => {
  it("nombra los países y «Resto del mundo»", () => {
    expect(countriesText(["AR"])).toBe("Argentina");
    expect(countriesText(["ZZ"])).toBe("Resto del mundo");
    expect(countriesText(["ES", "AD"])).toBe("España, Andorra");
  });
});
